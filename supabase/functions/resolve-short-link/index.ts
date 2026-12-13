import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const PROJECT_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SECRET_KEYS = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
const PUBLISHABLE_KEYS = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}");
const LEGACY_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const LEGACY_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_KEY = SECRET_KEYS.default || LEGACY_SERVICE_KEY;
const PUBLISHABLE_KEY = PUBLISHABLE_KEYS.default || LEGACY_ANON_KEY;
const BUCKET = "lumashare-files";
const ALLOWED_ORIGIN = "https://ferifest.github.io";

const corsHeaders = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "apikey, content-type",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin"
};

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (origin && origin !== ALLOWED_ORIGIN) {
    return new Response("Origin not allowed", { status: 403 });
  }

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== "GET") {
    return Response.json({ error: "Method not allowed" }, { status: 405, headers: corsHeaders });
  }

  const suppliedKey = req.headers.get("apikey") ?? "";
  if (!PUBLISHABLE_KEY || suppliedKey !== PUBLISHABLE_KEY) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: corsHeaders });
  }

  const code = new URL(req.url).searchParams.get("code")?.trim() ?? "";
  if (!/^[A-Za-z0-9]{6}$/.test(code)) {
    return Response.json({ error: "Invalid share code" }, { status: 400, headers: corsHeaders });
  }

  if (!PROJECT_URL || !SERVICE_KEY) {
    console.error("Missing server-side Supabase keys.");
    return Response.json({ error: "Link resolver is not configured" }, { status: 503, headers: corsHeaders });
  }

  const query = new URL("/rest/v1/share_links", PROJECT_URL);
  query.searchParams.set("code", `eq.${code}`);
  query.searchParams.set("select", "storage_path");
  query.searchParams.set("limit", "1");

  const headers: Record<string, string> = {
    apikey: SERVICE_KEY,
    Accept: "application/json"
  };
  if (SERVICE_KEY.startsWith("eyJ")) {
    headers.Authorization = `Bearer ${SERVICE_KEY}`;
  }

  const lookup = await fetch(query, { headers });
  if (!lookup.ok) {
    console.error("Share lookup failed:", lookup.status, await lookup.text());
    return Response.json({ error: "Unable to resolve link" }, { status: 502, headers: corsHeaders });
  }

  const rows = await lookup.json();
  const storagePath = Array.isArray(rows) ? rows[0]?.storage_path : null;
  if (!storagePath) {
    return Response.json({ error: "Link not found" }, { status: 404, headers: corsHeaders });
  }

  const encodedPath = storagePath.split("/").map((part: string) => encodeURIComponent(part)).join("/");
  const fileUrl = `${PROJECT_URL.replace(/\/$/, "")}/storage/v1/object/public/${BUCKET}/${encodedPath}`;

  return Response.json(
    { url: fileUrl },
    { status: 200, headers: { ...corsHeaders, "Cache-Control": "public, max-age=60" } }
  );
});
