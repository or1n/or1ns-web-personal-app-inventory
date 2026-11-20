// HTTP helpers come from the shared layer (web-apps/shared/node), so every app answers the same safe way.
import { BODY_LIMIT } from "./config.mjs";
import { send, readBody as sharedReadBody, readJson as sharedReadJson, serveFile, guard } from "../../../shared/node/http.mjs";

export { send, serveFile, guard };
export const readBody = (req, limit = BODY_LIMIT) => sharedReadBody(req, limit);
export const readJson = (req, limit = BODY_LIMIT) => sharedReadJson(req, limit);
