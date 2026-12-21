/** The message to show for a failed API call: first validation error, server message, or the fallback. */
export const errorText = (err, fallback) =>
  Object.values(err?.response?.data?.errors || {}).flat()[0] || err?.response?.data?.message || fallback
