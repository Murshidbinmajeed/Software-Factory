import React, { useEffect, useState } from 'react';
import { Loader2Icon, PlusIcon, Trash2Icon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';

import { api } from './api.js';
import { Confirm, Field, GroupTitle, Hint, Modal, Notice, PageTitle, Tip } from './parts.jsx';

const BLANK = { name: '', description: '', kind: 'local', command: '', args: [], env: {}, url: '', headers: {} };
const VALUE_HINT = 'Saved encrypted, not shown again, and never given to the agents. ${NAME} takes the value from an environment variable of this computer.';

// {a: "1"} <-> [["a", "1"]], so that a name can be edited while it is typed.
const toForm = s => ({ ...s, args: s.args.join('\n'), env: Object.entries(s.env), headers: Object.entries(s.headers) });
const toServer = f => ({
  ...f, args: f.args.split('\n').map(a => a.trim()).filter(Boolean),
  env: Object.fromEntries(f.env.filter(([k]) => k.trim())),
  headers: Object.fromEntries(f.headers.filter(([k]) => k.trim())),
});

// Reads the JSON that the documentation of most MCP servers tells you to copy.
function readSnippet(text) {
  let data;
  try { data = JSON.parse(text); } catch {
    try { data = JSON.parse('{' + text.trim().replace(/,$/, '') + '}'); } catch { throw new Error('That is not valid JSON.'); }
  }
  let servers = data?.mcpServers || data?.servers || data;
  if (servers?.command || servers?.url) servers = { '': servers };
  const [name, s] = Object.entries(servers || {})[0] || [];
  if (typeof s?.command !== 'string' && typeof s?.url !== 'string') throw new Error('No MCP server found in that JSON.');
  if (s.type === 'sse') throw new Error('That server uses the old SSE connection, which is not supported. Look for its "HTTP" address.');
  const texts = o => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, String(v)]));
  return {
    name: name.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^[^a-z]+|-+$/g, ''),
    kind: s.url ? 'http' : 'local', command: s.command || '', args: (s.args || []).map(String),
    env: texts(s.env), url: s.url || '', headers: texts(s.headers),
  };
}

function Pairs({ title, rows, onChange, nameLabel, addLabel }) {
  const set = (i, j, value) => onChange(rows.map((r, n) => n === i ? r.map((x, m) => m === j ? value : x) : r));
  return (
    <div className="grid gap-2">
      <div>
        <GroupTitle>{title}</GroupTitle>
        <Hint>{VALUE_HINT}</Hint>
      </div>
      {rows.map(([key, value], i) => (
        <div key={i} className="flex gap-2">
          <Input aria-label={nameLabel} placeholder={nameLabel} value={key} onChange={e => set(i, 0, e.target.value)}
            disabled={value === null} />
          <Input aria-label="Value" value={value ?? ''} onChange={e => set(i, 1, e.target.value)}
            placeholder={value === null ? 'saved (type to replace)' : 'Value'} />
          <Button variant="ghost" size="icon" className="shrink-0" aria-label={'Remove ' + key}
            onClick={() => onChange(rows.filter((_, n) => n !== i))}>
            <Trash2Icon />
          </Button>
        </div>
      ))}
      <div>
        <Button variant="outline" size="sm" onClick={() => onChange([...rows, ['', '']])}>
          <PlusIcon data-icon="inline-start" />{addLabel}
        </Button>
      </div>
    </div>
  );
}

function ServerDialog({ server, names, onClose, onSaved }) {
  const isNew = !server.name;
  const [form, setForm] = useState(() => toForm(server));
  const [snippet, setSnippet] = useState('');
  const [error, setError] = useState(null);
  const set = key => e => setForm({ ...form, [key]: e.target.value });

  const paste = text => {
    setSnippet(text);
    setError(null);
    if (!text.trim()) return;
    try { setForm({ ...form, ...toForm({ ...BLANK, ...readSnippet(text), description: form.description }) }); }
    catch (err) { setError(err.message); }
  };

  const save = async () => {
    const name = form.name.trim();
    if (isNew && names.includes(name)) return setError('An MCP server named ' + name + ' already exists.');
    if (!name) return setError('Give the server a name.');
    try {
      await api('PUT', '/mcp/' + encodeURIComponent(name), toServer(form));
      await onSaved(name);
    } catch (err) { setError(err.message); }
  };

  return (
    <Modal onClose={onClose} onSubmit={save} title={isNew ? 'Add an MCP server' : 'Edit ' + server.name}
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit">Save</Button>
      </>}>
      {isNew && (
        <Field label="Paste its JSON configuration (optional)"
          hint="Most MCP servers give you this to copy. It fills in the fields below.">
          <Textarea value={snippet} onChange={e => paste(e.target.value)} className="max-h-48 min-h-20 font-mono text-[13px]! leading-normal"
            placeholder={'{ "mcpServers": { "name": { "command": "npx", "args": [...] } } }'} />
        </Field>
      )}
      <Field label="Name" hint="Short id: lowercase letters, digits and dashes">
        <Input value={form.name} onChange={set('name')} disabled={!isNew} />
      </Field>
      <Field label="What it is for" hint="Workers that have it read this.">
        <Input value={form.description} onChange={set('description')} />
      </Field>
      <Tabs value={form.kind} onValueChange={kind => setForm({ ...form, kind })}>
        <TabsList>
          <TabsTrigger value="local" className="px-3">Program on this computer</TabsTrigger>
          <TabsTrigger value="http" className="px-3">Web address (HTTP)</TabsTrigger>
        </TabsList>
      </Tabs>
      {form.kind === 'local' ? (
        <>
          <Field label="Command">
            <Input value={form.command} onChange={set('command')} placeholder="npx" />
          </Field>
          <Field label="Arguments" hint="One per line. These are shown to anyone using this page: put secrets below.">
            <Textarea value={form.args} onChange={set('args')} className="max-h-48 min-h-16" placeholder={'-y\n@playwright/mcp@latest'} />
          </Field>
          <Pairs title="Environment variables" nameLabel="Name" addLabel="Add variable"
            rows={form.env} onChange={env => setForm({ ...form, env })} />
        </>
      ) : (
        <>
          <Field label="Address">
            <Input value={form.url} onChange={set('url')} placeholder="https://example.com/mcp" />
          </Field>
          <Pairs title="Headers, such as Authorization" nameLabel="Header" addLabel="Add header"
            rows={form.headers} onChange={headers => setForm({ ...form, headers })} />
        </>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </Modal>
  );
}

function ServerCard({ server, onEdit, onDelete }) {
  const [test, setTest] = useState(null); // null, 'busy', {tools} or {error}
  const content = JSON.stringify(server);
  useEffect(() => setTest(null), [content]);

  const run = async () => {
    setTest('busy');
    try { setTest(await api('POST', '/mcp/' + server.name + '/test')); }
    catch (err) { setTest({ error: err.message }); }
  };

  return (
    <Card>
      <CardContent className="grid gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-base font-medium">{server.name}</h3>
            <Badge variant="outline">{server.kind === 'local' ? 'program' : 'web'}</Badge>
          </div>
          {server.description && <p>{server.description}</p>}
        </div>
        <p className="font-mono text-[13px] text-muted-foreground [overflow-wrap:anywhere]">
          {server.kind === 'local' ? [server.command, ...server.args].join(' ') : server.url}
        </p>
        <p className="text-muted-foreground">
          {server.used_by.length ? 'Used by ' + server.used_by.join(', ')
            : 'No worker has it yet. Choose it in a worker on the Team tab.'}
        </p>
        <div className="mt-1 flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={run} disabled={test === 'busy'}>
            {test === 'busy' && <Loader2Icon data-icon="inline-start" className="animate-spin" />}
            {test === 'busy' ? 'Connecting…' : 'Test connection'}
          </Button>
          <Button size="sm" variant="ghost" onClick={onEdit}>Edit</Button>
          <Button size="sm" variant="destructive" onClick={onDelete}>Delete</Button>
        </div>
        {test?.error && <Notice tone="error" className="mt-1">{test.error}</Notice>}
        {test?.tools && (
          <Notice tone={test.tools.length ? 'success' : 'warning'} className="mt-1">
            {test.tools.length ? `Connected. It offers ${test.tools.length} tool${test.tools.length === 1 ? '' : 's'}:` : 'Connected, but it offers no tools.'}
            {test.tools.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {test.tools.map(t => (
                  <Tip key={t.name} text={t.description.slice(0, 300)}><Badge variant="secondary">{t.name}</Badge></Tip>
                ))}
              </div>
            )}
          </Notice>
        )}
      </CardContent>
    </Card>
  );
}

export default function McpTab({ servers, reload, notify, fail }) {
  const [editing, setEditing] = useState(null); // the server in the dialog
  const [deleting, setDeleting] = useState(null);

  const remove = async () => {
    setDeleting(null);
    try {
      await api('DELETE', '/mcp/' + deleting.name);
      await reload();
      notify('MCP server ' + deleting.name + ' deleted');
    } catch (err) { fail(err); }
  };

  return (
    <div className="grid gap-6">
      <PageTitle title="MCP servers"
        about="Outside tools for your workers, such as a browser or GitHub. They are shared by all projects, and workers never see their keys.">
        <Button onClick={() => setEditing(BLANK)}><PlusIcon data-icon="inline-start" />Add server</Button>
      </PageTitle>
      {!servers.length && <Notice>No MCP servers yet.</Notice>}
      <div className="grid items-start gap-4 md:grid-cols-2">
        {servers.map(s => (
          <ServerCard key={s.name} server={s} onEdit={() => setEditing(s)} onDelete={() => setDeleting(s)} />
        ))}
      </div>
      {editing && (
        <ServerDialog server={editing} names={servers.map(s => s.name)} onClose={() => setEditing(null)}
          onSaved={async name => { setEditing(null); await reload(); notify('MCP server ' + name + ' saved'); }} />
      )}
      <Confirm open={!!deleting} title={`Delete ${deleting?.name}?`} action="Delete server"
        onConfirm={remove} onClose={() => setDeleting(null)}>
        Its settings and saved values are deleted for good.
      </Confirm>
    </div>
  );
}
