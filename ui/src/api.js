// Every call to the Python server goes through here.
export async function api(method, path, body) {
  const res = await fetch('/api' + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

export const money = n => '$' + (n || 0).toFixed(2);

export const duration = s =>
  s < 60 ? Math.round(s) + 's' : Math.floor(s / 60) + 'm ' + Math.round(s % 60) + 's';

// Working, waiting for an approval, or waiting for its turn.
export const isLive = status => ['running', 'waiting for you', 'queued'].includes(status);

// How an agent program is named in a list.
export const backendLabel = b => b.label + (b.installed === false ? ' (not installed)' : '');
