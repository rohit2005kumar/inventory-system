export function notFound(req, res) {
  res.status(404).json({ error: "Unknown endpoint." });
}
export function handleError(e, req, res, next) {
  if (res.headersSent) return next(e);
  const msg = {
    P2002: "Already recorded. Check the SKU, reference or shipment.",
    P2025: "Record not found.",
  }[e.code];
  if (!msg && !e.status)
    console.error(e.code || e.name, e.message?.slice(-150));
  res.status(e.status || (msg ? 409 : 500)).json({
    error:
      msg ||
      (e.status
        ? e.message
        : "Request failed. Refresh and check the saved state before retrying."),
  });
}
