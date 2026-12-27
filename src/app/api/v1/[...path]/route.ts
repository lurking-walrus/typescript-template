import { handleApiRequest } from "@/lib/cli/api";

/** Every `/api/v1` operation (src/lib/cli/api.ts). Files beside this one take precedence. */
export const GET = handleApiRequest;
export const POST = handleApiRequest;
export const PUT = handleApiRequest;
export const PATCH = handleApiRequest;
export const DELETE = handleApiRequest;
