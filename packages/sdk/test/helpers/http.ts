/** Minimal `fetch` responses, as far as the transport reads them. */

export const jsonResponse = (body: unknown) =>
  ({
    ok: true,
    status: 200,
    json: async () => body
  }) as Response;

export const errorResponse = (status: number, body = `error ${status}`) =>
  ({
    ok: false,
    status,
    text: async () => body
  }) as Response;
