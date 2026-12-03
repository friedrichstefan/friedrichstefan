const API = 'https://api.github.com';

export async function rest(path, { token, method = 'GET', body } = {}) {
  const res = await fetch(path.startsWith('http') ? path : API + path, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'commit-city-stf',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`);
  return res.status === 204 ? null : res.json();
}

export async function graphql(token, query, variables) {
  const res = await rest('/graphql', { token, method: 'POST', body: { query, variables } });
  if (res.errors?.length) throw new Error(`GraphQL: ${res.errors.map((e) => e.message).join('; ')}`);
  return res.data;
}

export const commentOnIssue = (repo, issue, body, token) =>
  rest(`/repos/${repo}/issues/${issue}/comments`, { token, method: 'POST', body: { body } });

export const closeIssue = (repo, issue, reason, token) =>
  rest(`/repos/${repo}/issues/${issue}`, { token, method: 'PATCH', body: { state: 'closed', state_reason: reason } });

export async function fetchDataUri(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const type = res.headers.get('content-type')?.split(';')[0] ?? 'image/png';
    return `data:${type};base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`;
  } catch { return null; }
}
