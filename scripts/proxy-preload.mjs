/**
 * Route node's global fetch through an HTTP proxy (for sandboxed/proxied envs).
 * Reads HTTP_PROXY / http_proxy. No-op if unset. Preload with `node --import`.
 */
import { ProxyAgent, setGlobalDispatcher } from "undici";

const proxy = process.env.HTTP_PROXY || process.env.http_proxy;
if (proxy) {
	setGlobalDispatcher(new ProxyAgent(proxy));
}
