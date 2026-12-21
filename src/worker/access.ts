import { createRemoteJWKSet, jwtVerify } from "jose";
import { jsonResponse } from "../lib/http";
import type { NotionRagMcpBindings } from "./bindings";

let cachedKeys: { issuer: string; keys: ReturnType<typeof createRemoteJWKSet> } | undefined;

export async function validateAccess(
  request: Request,
  env: NotionRagMcpBindings,
): Promise<Response | undefined> {
  const domain = env.ACCESS_TEAM_DOMAIN?.trim().toLowerCase();
  const audience = env.ACCESS_AUD?.trim();
  if (!domain || !/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(domain) || !audience) {
    return jsonResponse({ status: "access_not_configured" }, 503);
  }

  const assertion = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!assertion) return jsonResponse({ status: "unauthorized" }, 401);

  const issuer = `https://${domain}`;
  if (cachedKeys?.issuer !== issuer) {
    cachedKeys = { issuer, keys: createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer)) };
  }
  try {
    await jwtVerify(assertion, cachedKeys.keys, {
      issuer,
      audience,
      algorithms: ["RS256"],
      requiredClaims: ["exp"],
    });
  } catch {
    return jsonResponse({ status: "unauthorized" }, 401);
  }
}
