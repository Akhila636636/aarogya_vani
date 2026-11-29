let token = sessionStorage.getItem("av_token") || "";
export const setToken = (t) => { token = t; t ? sessionStorage.setItem("av_token", t) : sessionStorage.removeItem("av_token"); };

export async function api(path, { method = "GET", body, form } = {}) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  if (body) headers["Content-Type"] = "application/json";
  let r;
  try { r = await fetch("/api" + path, { method, headers, body: form || (body && JSON.stringify(body)) }); }
  catch { throw new Error("Can't reach the server. Check your connection and try again."); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && token) { setToken(""); location.reload(); }
  if (!r.ok) throw new Error(j.error || "Something went wrong.");
  return j;
}

export const audioForm = (blob, extra = {}) => {
  const f = new FormData();
  f.append("audio", blob, "chunk.webm");
  Object.entries(extra).forEach(([k, v]) => f.append(k, v));
  return f;
};
