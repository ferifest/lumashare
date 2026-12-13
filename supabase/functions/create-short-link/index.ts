import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const PROJECT_URL = Deno.env.get("SUPABASE_URL") ?? "";
function readKey(name: string, fallbackName: string): string {
  const raw = Deno.env.get(name) ?? "";
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed === "string") return parsed;
      if (parsed && typeof parsed === "object") {
        return parsed.default || Object.values(parsed)[0] as string || "";
      }
    } catch { return raw; }
  }
  return Deno.env.get(fallbackName) ?? "";
}
const PUBLISHABLE_KEY = readKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
const ALLOWED_ORIGIN = "https://ferifest.github.io";
const SHORT_DOMAIN = "https://v.gd/";
const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const corsHeaders = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin"
};

function makeSlug(): string {
  const bytes = new Uint8Array(5);
  crypto.getRandomValues(bytes);
  return [...bytes].map((value) => ALPHABET[value % ALPHABET.length]).join("");
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (origin && origin !== ALLOWED_ORIGIN) {
    return new Response("Origin not allowed", { status: 403 });
  }
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405, headers: corsHeaders });
  }

  const authorization = req.headers.get("authorization") ?? "";
  if (!authorization.startsWith("Bearer ") || !PUBLISHABLE_KEY) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: corsHeaders });
  }

  const supabase = createClient(PROJECT_URL, PUBLISHABLE_KEY, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
  const { data: userData, error: userError } = await supabase.auth.getUser();
  const user = userData?.user;
  if (userError || !user || user.is_anonymous !== true) {
    return Response.json({ error: "Anonymous owner session required" }, { status: 401, headers: corsHeaders });
  }

  let body: { fileId?: string };
  try { body = await req.json(); }
  catch { return Response.json({ error: "Invalid JSON" }, { status: 400, headers: corsHeaders }); }
  const fileId = String(body.fileId ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(fileId)) {
    return Response.json({ error: "Invalid file id" }, { status: 400, headers: corsHeaders });
  }

  const { data: file, error: fileError } = await supabase
    .from("files").select("id, storage_path").eq("id", fileId).eq("owner_id", user.id).single();
  if (fileError || !file) {
    return Response.json({ error: "File not found" }, { status: 404, headers: corsHeaders });
  }

  const { data: existing, error: linkError } = await supabase
    .from("share_links").select("external_url").eq("file_id", fileId).maybeSingle();
  if (linkError) {
    return Response.json({ error: "Unable to read share record" }, { status: 500, headers: corsHeaders });
  }
  if (existing?.external_url) {
    return Response.json({ shortUrl: existing.external_url }, { status: 200, headers: corsHeaders });
  }

  const encodedPath = file.storage_path.split("/").map((part: string) => encodeURIComponent(part)).join("/");
  const targetUrl = `${PROJECT_URL.replace(/\/$/, "")}/storage/v1/object/public/lumashare-files/${encodedPath}`;

  let shortUrl = "";
  let lastMessage = "";
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const apiUrl = new URL("https://v.gd/create.php");
    apiUrl.searchParams.set("format", "simple");
    apiUrl.searchParams.set("url", targetUrl);
    apiUrl.searchParams.set("shorturl", makeSlug());

    try {
      const response = await fetch(apiUrl, {
        headers: { "User-Agent": "LumaShare/1.0 (+https://ferifest.github.io/lumashare/)" }
      });
      const text = (await response.text()).trim();
      if (response.ok && new RegExp("^" + SHORT_DOMAIN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[A-Za-z0-9]{5}$").test(text)) {
        shortUrl = text;
        break;
      }
      lastMessage = text.slice(0, 250);
      // v.gd uses HTTP 406 / error code 2 for an unavailable custom slug.
      if (response.status === 406) continue;
      console.error("v.gd returned an error:", response.status, lastMessage);
      return Response.json({ error: "Бесплатный сервис сокращения временно недоступен. Повторите попытку." }, { status: 502, headers: corsHeaders });
    } catch (error) {
      console.error("v.gd request failed:", error);
      return Response.json({ error: "Не удалось связаться с сервисом коротких ссылок." }, { status: 502, headers: corsHeaders });
    }
  }

  if (!shortUrl) {
    console.error("Could not allocate a v.gd slug:", lastMessage);
    return Response.json({ error: "Не удалось подобрать свободный короткий адрес. Повторите попытку." }, { status: 502, headers: corsHeaders });
  }

  const { error: updateError } = await supabase
    .from("share_links").update({ external_url: shortUrl }).eq("file_id", fileId);
  if (updateError) {
    console.error("Failed to save short URL:", updateError);
    return Response.json({ error: "Короткая ссылка создана, но не удалось сохранить её в библиотеке." }, { status: 500, headers: corsHeaders });
  }

  return Response.json({ shortUrl }, { status: 200, headers: corsHeaders });
});
