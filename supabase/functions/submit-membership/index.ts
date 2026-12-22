import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") ?? "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json"
};

const requiredFields = [
  "title", "fullName", "gender", "country", "email", "phone",
  "institution", "qualification", "position", "interest", "statement"
];
const allowedValues = {
  title: new Set(["Mr.", "Ms.", "Mrs.", "Dr.", "Prof."]),
  gender: new Set(["Female", "Male", "Prefer not to state"]),
  qualification: new Set([
    "Primary / Junior Secondary", "Senior Secondary School", "OND / NCE / HND",
    "B.Sc / Undergraduate", "M.Sc / M.Phil", "Ph.D", "Industry / Executive"
  ]),
  interest: new Set([
    "Campus S.T.E.A.M. Chapter", "International Space Tours & Space Camp",
    "JAXA / European Student Internships", "Satellite & Atmospheric Research",
    "Space Media, Policy & Astro-Tourism", "Corporate / Institutional MoU"
  ])
};

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders });

function clean(value: unknown, maxLength: number) {
  return String(value ?? "").trim().replace(/[\u0000-\u001f\u007f]/g, "").slice(0, maxLength);
}

async function fingerprint(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > 16_000) return json({ error: "Request is too large." }, 413);

  try {
    const input = await request.json();
    if (clean(input.websiteCheck, 100)) return json({ error: "Invalid submission" }, 400);
    const turnstileSecret = Deno.env.get("TURNSTILE_SECRET_KEY");
    if (turnstileSecret) {
      const token = clean(input.turnstileToken, 2048);
      if (!token) return json({ error: "Please complete the security check." }, 400);
      const verification = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ secret: turnstileSecret, response: token })
      });
      const result = await verification.json();
      if (!result.success) {
        console.error("Turnstile verification failed:", result["error-codes"] ?? ["unknown-error"]);
        return json({ error: "Security verification failed. Please try again." }, 403);
      }
    }

    const data = Object.fromEntries(requiredFields.map((field) => [field, clean(input[field], field === "statement" ? 4000 : 255)]));
    const missing = requiredFields.filter((field) => !data[field]);
    if (missing.length) return json({ error: "Please complete all required fields." }, 400);
    data.email = data.email.toLowerCase();
    if (data.fullName.length < 2 || data.fullName.length > 120) return json({ error: "Please provide a valid full name." }, 400);
    if (data.statement.length < 10) return json({ error: "Please provide a little more detail in your statement." }, 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(data.email) || data.email.length > 254) return json({ error: "Please provide a valid email address." }, 400);
    if (!/^\+?[0-9][0-9 ()-]{6,20}$/.test(data.phone)) return json({ error: "Please provide a valid phone number." }, 400);
    for (const [field, values] of Object.entries(allowedValues)) {
      if (!values.has(data[field])) return json({ error: `Invalid ${field} value.` }, 400);
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );
    const forwardedFor = request.headers.get("x-forwarded-for") ?? "unknown";
    const requestFingerprint = await fingerprint(forwardedFor.split(",")[0].trim());
    const cooldownSince = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { data: recentByEmail } = await supabase.from("membership_applications")
      .select("id").eq("email", data.email.toLowerCase()).gte("created_at", cooldownSince).limit(1);
    const { data: recentByFingerprint } = await supabase.from("membership_applications")
      .select("id").eq("request_fingerprint", requestFingerprint)
      .gte("created_at", new Date(Date.now() - 60 * 1000).toISOString()).limit(3);
    if (recentByEmail?.length || (recentByFingerprint?.length ?? 0) >= 3) {
      return json({ error: "Please wait before submitting another application." }, 429);
    }
    const referenceCode = `STSA-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const { error } = await supabase.from("membership_applications").insert({
      reference_code: referenceCode,
      title: data.title,
      full_name: data.fullName,
      gender: data.gender,
      country: data.country,
      email: data.email,
      phone: data.phone,
      institution: data.institution,
      qualification: data.qualification,
      position: data.position,
      interest: data.interest,
      statement: data.statement,
      request_fingerprint: requestFingerprint
    });
    if (error) throw error;

    const resendKey = Deno.env.get("RESEND_API_KEY");
    const recipient = Deno.env.get("APPLICATION_NOTIFICATION_EMAIL") ?? "stsregionalpresident@carnasrda.com";
    if (resendKey) {
      const resendHeaders = { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" };
      const sendEmail = (payload: Record<string, unknown>) => fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: resendHeaders,
        body: JSON.stringify(payload)
      });
      await sendEmail({
          from: Deno.env.get("EMAIL_FROM") ?? "STSA Applications <onboarding@resend.dev>",
          to: [recipient],
          reply_to: data.email,
          subject: `New STSA membership application ${referenceCode}`,
          text: `${referenceCode}\n\n${data.title} ${data.fullName}\n${data.email}\n${data.phone}\n${data.country}\n${data.institution}\n${data.qualification}\n${data.position}\n${data.interest}\n\n${data.statement}`
      });
      const welcomeResult = await sendEmail({
        from: Deno.env.get("EMAIL_FROM") ?? "STSA Applications <onboarding@resend.dev>",
        to: [data.email],
        subject: "Welcome to Space Tourism Society Africa",
        text: `Dear ${data.title} ${data.fullName},\n\nWelcome to Space Tourism Society Africa. Your application has been received successfully, and you are now welcomed as a probationary member while the Secretariat completes its review.\n\nApplication reference: ${referenceCode}\n\nPlease join the STSA WhatsApp community here:\nhttps://chat.whatsapp.com/Ir6UIgoTuJTA9ZNW6wr0z8?mode=ac_t\n\nWe look forward to having you with us.\n\nSpace Tourism Society Africa Secretariat`
      });
      if (!welcomeResult.ok) console.error("Welcome email failed:", await welcomeResult.text());
    }
    return json({ referenceCode });
  } catch (error) {
    console.error(error);
    return json({ error: "We could not submit your application. Please try again later." }, 500);
  }
});
