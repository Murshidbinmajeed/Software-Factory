import React, { useEffect, useState } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import FormHelperText from '@mui/material/FormHelperText';
import IconButton from '@mui/material/IconButton';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutlined';

import { api } from './api.js';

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
    <Box>
      <Typography variant="subtitle2">{title}</Typography>
      <FormHelperText>{VALUE_HINT}</FormHelperText>
      <Stack spacing={1.5} sx={{ mt: 1 }}>
        {rows.map(([key, value], i) => (
          <Stack key={i} direction="row" spacing={1}>
            <TextField label={nameLabel} value={key} onChange={e => set(i, 0, e.target.value)}
              disabled={value === null} />
            <TextField label="Value" value={value ?? ''} onChange={e => set(i, 1, e.target.value)}
              placeholder={value === null ? 'saved (type to replace)' : ''}
              slotProps={{ inputLabel: { shrink: true } }} />
            <IconButton aria-label={'Remove ' + key} onClick={() => onChange(rows.filter((_, n) => n !== i))}>
              <DeleteIcon fontSize="small" />
            </IconButton>
          </Stack>
        ))}
        <Box><Button size="small" startIcon={<AddIcon />} onClick={() => onChange([...rows, ['', '']])}>{addLabel}</Button></Box>
      </Stack>
    </Box>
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

  const save = async event => {
    event.preventDefault();
    const name = form.name.trim();
    if (isNew && names.includes(name)) return setError('An MCP server named ' + name + ' already exists.');
    if (!name) return setError('Give the server a name.');
    try {
      await api('PUT', '/mcp/' + encodeURIComponent(name), toServer(form));
      await onSaved(name);
    } catch (err) { setError(err.message); }
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <Box component="form" onSubmit={save} autoComplete="off" sx={{ display: 'contents' }}>
        <DialogTitle>{isNew ? 'Add an MCP server' : 'Edit ' + server.name}</DialogTitle>
        <DialogContent>
          <Stack spacing={2.5} sx={{ mt: 1 }}>
            {isNew && (
              <TextField label="Paste its JSON configuration (optional)" value={snippet} multiline minRows={3} maxRows={8}
                onChange={e => paste(e.target.value)} placeholder={'{ "mcpServers": { "name": { "command": "npx", "args": [...] } } }'}
                helperText="Most MCP servers give you this to copy. It fills in the fields below."
                slotProps={{ inputLabel: { shrink: true }, htmlInput: { style: { fontFamily: 'monospace', fontSize: 13 } } }} />
            )}
            <TextField label="Name" value={form.name} onChange={set('name')} disabled={!isNew}
              helperText="Short id: lowercase letters, digits and dashes" />
            <TextField label="What it is for" value={form.description} onChange={set('description')}
              helperText="Workers that have it read this." />
            <ToggleButtonGroup exclusive size="small" value={form.kind}
              onChange={(_, kind) => kind && setForm({ ...form, kind })}>
              <ToggleButton value="local">Program on this computer</ToggleButton>
              <ToggleButton value="http">Web address (HTTP)</ToggleButton>
            </ToggleButtonGroup>
            {form.kind === 'local' ? (
              <>
                <TextField label="Command" value={form.command} onChange={set('command')} placeholder="npx" />
                <TextField label="Arguments" value={form.args} onChange={set('args')} multiline minRows={2}
                  placeholder={'-y\n@playwright/mcp@latest'} helperText="One per line. These are shown to anyone using this page: put secrets below."
                  slotProps={{ inputLabel: { shrink: true } }} />
                <Pairs title="Environment variables" nameLabel="Name" addLabel="Add variable"
                  rows={form.env} onChange={env => setForm({ ...form, env })} />
              </>
            ) : (
              <>
                <TextField label="Address" value={form.url} onChange={set('url')} placeholder="https://example.com/mcp" />
                <Pairs title="Headers, such as Authorization" nameLabel="Header" addLabel="Add header"
                  rows={form.headers} onChange={headers => setForm({ ...form, headers })} />
              </>
            )}
          </Stack>
        </DialogContent>
        {error && <Alert severity="error" sx={{ mx: 3 }}>{error}</Alert>}
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="contained">Save</Button>
        </DialogActions>
      </Box>
    </Dialog>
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
      <CardContent>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <Typography variant="h6">{server.name}</Typography>
          <Chip size="small" variant="outlined" label={server.kind === 'local' ? 'program' : 'web'} />
        </Stack>
        {server.description && <Typography>{server.description}</Typography>}
        <Typography variant="body2" color="text.secondary"
          sx={{ fontFamily: 'monospace', overflowWrap: 'anywhere', my: 1 }}>
          {server.kind === 'local' ? [server.command, ...server.args].join(' ') : server.url}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {server.used_by.length ? 'Used by ' + server.used_by.join(', ')
            : 'No worker has it yet. Choose it in a worker on the Team tab.'}
        </Typography>
        <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
          <Button size="small" variant="outlined" onClick={run} disabled={test === 'busy'}
            startIcon={test === 'busy' ? <CircularProgress size={14} /> : null}>
            {test === 'busy' ? 'Connecting…' : 'Test connection'}
          </Button>
          <Button size="small" onClick={onEdit}>Edit</Button>
          <Button size="small" color="error" onClick={onDelete}>Delete</Button>
        </Stack>
        {test?.error && <Alert severity="error" sx={{ mt: 2, overflowWrap: 'anywhere' }}>{test.error}</Alert>}
        {test?.tools && (
          <Alert severity={test.tools.length ? 'success' : 'warning'} sx={{ mt: 2 }}>
            {test.tools.length ? `Connected. It offers ${test.tools.length} tool${test.tools.length === 1 ? "" : "s"}:` : 'Connected, but it offers no tools.'}
            <Stack direction="row" useFlexGap spacing={0.5} sx={{ flexWrap: 'wrap', mt: 1 }}>
              {test.tools.map(t => (
                <Tooltip key={t.name} title={t.description.slice(0, 300)}><Chip size="small" label={t.name} /></Tooltip>
              ))}
            </Stack>
          </Alert>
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
    <Stack spacing={3}>
      <Stack direction="row" spacing={2} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
        <Box>
          <Typography variant="h6" component="h2">MCP servers</Typography>
          <Typography color="text.secondary">
            Outside tools for your workers, such as a browser, GitHub or a database. Shared by all
            projects; a worker only gets the ones you choose for it. Workers never see the keys: the
            platform keeps them, and records every tool call in the run’s activity.
          </Typography>
        </Box>
        <Button variant="contained" startIcon={<AddIcon />} sx={{ flexShrink: 0 }}
          onClick={() => setEditing(BLANK)}>Add server</Button>
      </Stack>
      {!servers.length && <Alert severity="info">No MCP servers yet.</Alert>}
      <Box sx={{ display: 'grid', gap: 2, alignItems: 'start',
                 gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))' } }}>
        {servers.map(s => (
          <ServerCard key={s.name} server={s} onEdit={() => setEditing(s)} onDelete={() => setDeleting(s)} />
        ))}
      </Box>
      {editing && (
        <ServerDialog server={editing} names={servers.map(s => s.name)} onClose={() => setEditing(null)}
          onSaved={async name => { setEditing(null); await reload(); notify('MCP server ' + name + ' saved'); }} />
      )}
      <Dialog open={!!deleting} onClose={() => setDeleting(null)}>
        <DialogTitle>Delete {deleting?.name}?</DialogTitle>
        <DialogContent>
          <DialogContentText>Its settings and saved values are deleted for good.</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleting(null)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={remove}>Delete server</Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
