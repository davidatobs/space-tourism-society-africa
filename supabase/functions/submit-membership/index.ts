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

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders });

function clean(value: unknown, maxLength: number) {
  return String(value ?? "").trim().replace(/[\u0000-\u001f\u007f]/g, "").slice(0, maxLength);
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const input = await request.json();
    if (clean(input.websiteCheck, 100)) return json({ error: "Invalid submission" }, 400);

    const data = Object.fromEntries(requiredFields.map((field) => [field, clean(input[field], field === "statement" ? 4000 : 255)]));
    const missing = requiredFields.filter((field) => !data[field]);
    if (missing.length) return json({ error: "Please complete all required fields." }, 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) return json({ error: "Please provide a valid email address." }, 400);

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );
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
      statement: data.statement
    });
    if (error) throw error;

    const resendKey = Deno.env.get("RESEND_API_KEY");
    const recipient = Deno.env.get("APPLICATION_NOTIFICATION_EMAIL") ?? "stsregionalpresident@carnasrda.com";
    if (resendKey) {
      await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: Deno.env.get("EMAIL_FROM") ?? "STSA Applications <onboarding@resend.dev>",
          to: [recipient],
          reply_to: data.email,
          subject: `New STSA membership application ${referenceCode}`,
          text: `${referenceCode}\n\n${data.title} ${data.fullName}\n${data.email}\n${data.phone}\n${data.country}\n${data.institution}\n${data.qualification}\n${data.position}\n${data.interest}\n\n${data.statement}`
        })
      });
    }
    return json({ referenceCode });
  } catch (error) {
    console.error(error);
    return json({ error: "We could not submit your application. Please try again later." }, 500);
  }
});
