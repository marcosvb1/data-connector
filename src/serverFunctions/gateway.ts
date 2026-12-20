import { env } from "cloudflare:workers";
import { createServerFn } from "@tanstack/react-start";
import { ConfigurationError, gatewayUrl } from "@every-app/sdk/server";
import { ensureUserMiddleware } from "@every-app/sdk/tanstack-start";

/**
 * The Gateway's origin (in `everyapp dev`, the local launcher's): the way
 * back to the other apps, and the host the light/dark cookie is set on so
 * the launcher and every app share the pick. Null when the Worker has no
 * GATEWAY_URL; the pick then stays in this app's localStorage.
 *
 * Also who is signed in (`me`), for the account menu at the foot of the
 * sidebar (AppFrame, from the design system).
 */
export const getGatewayUrl = createServerFn()
  .middleware([ensureUserMiddleware])
  .handler(({ context }) => {
    const user = context.user;
    const me = {
      email: user.email,
      orgName: user.orgName ?? null,
      orgRole: user.orgRole,
    };
    try {
      return { gatewayUrl: new URL(gatewayUrl(env)).origin, me };
    } catch (error) {
      if (!(error instanceof ConfigurationError)) throw error;
      return { gatewayUrl: null, me };
    }
  });
