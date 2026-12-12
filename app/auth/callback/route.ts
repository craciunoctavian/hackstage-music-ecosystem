import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { configuration, Supabase } from "@/lib/supabase";

export async function GET(request: NextRequest) {
    const origin = process.env.HACKSTAGE_ORIGIN || request.nextUrl.origin;
    const config = configuration();
    const code = request.nextUrl.searchParams.get("code");
    let destination = "/?auth=retry";
    if (config && code) {
        try {
            await new Supabase(config, await cookies(), origin).confirm(code);
            destination = "/";
        } catch {
            // A link opened on another device must not start a session there.
        }
    }
    const redirect = NextResponse.redirect(new URL(destination, origin), 303);
    redirect.headers.set("Cache-Control", "no-store");
    redirect.headers.set("Referrer-Policy", "no-referrer");
    return redirect;
}
