import React, { useEffect, useMemo, useState } from 'react';
import Alert from '@mui/material/Alert';
import Autocomplete from '@mui/material/Autocomplete';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Checkbox from '@mui/material/Checkbox';
import Chip from '@mui/material/Chip';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import Divider from '@mui/material/Divider';
import FormControlLabel from '@mui/material/FormControlLabel';
import FormGroup from '@mui/material/FormGroup';
import FormHelperText from '@mui/material/FormHelperText';
import List from '@mui/material/List';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemText from '@mui/material/ListItemText';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import AddIcon from '@mui/icons-material/Add';
import CopyIcon from '@mui/icons-material/ContentCopy';
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutlined';
import GroupAddIcon from '@mui/icons-material/GroupAddOutlined';
import EditIcon from '@mui/icons-material/DriveFileRenameOutline';
import LibraryIcon from '@mui/icons-material/LocalLibraryOutlined';
import SaveIcon from '@mui/icons-material/SaveOutlined';
import BookmarkIcon from '@mui/icons-material/BookmarkAddOutlined';

import { api, money } from './api.js';
import Links from './Links.jsx';
import { AddTeamDialog, SaveTeamDialog } from './TeamsDialog.jsx';

const TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash', 'WebSearch', 'WebFetch'];
const BLANK = { name: '', title: '', description: '', reports_to: '', model: '', backend: '',
                tools: '', allow: [], mcp: [], approval: false, folder: '', role: '' };

const backendLabel = b => b.label + (b.installed === false ? ' (not installed)' : '');

function SectionTitle({ children }) {
  return <Typography variant="overline" color="text.secondary" component="h2">{children}</Typography>;
}

// ---------- org chart ----------

function OrgNode({ agent, agents, depth, selected, onSelect }) {
  const reports = agents.filter(a => a.reports_to === agent.name);
  return (
    <>
      <ListItemButton selected={agent.name === selected} onClick={() => onSelect(agent.name)}
        sx={{ borderRadius: 2, ml: depth * 2.5, py: 0.5,
              borderLeft: depth ? 2 : 0, borderColor: 'divider' }}>
        <ListItemText
          primary={
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <Typography sx={{ fontWeight: 600 }}>{agent.name}</Typography>
              {agent.approval && <Chip size="small" color="warning" variant="outlined" label="needs approval" />}
              {agent.folder && <Chip size="small" color="primary" variant="outlined" label={agent.folder + '/'} />}
              {agent.backend && <Chip size="small" variant="outlined" label={agent.backend} />}
            </Stack>
          }
          secondary={agent.title + ' · ' + ([...(agent.tools ? agent.tools.split(',') : []), ...agent.mcp].join(', ') || 'no tools')}
          slotProps={{ secondary: { noWrap: true } }}
        />
      </ListItemButton>
      {reports.map(r => (
        <OrgNode key={r.name} agent={r} agents={agents} depth={depth + 1}
          selected={selected} onSelect={onSelect} />
      ))}
    </>
  );
}

function OrgChart({ project, selected, onSelect, onNew, onLibrary, onTeam }) {
  const names = new Set(project.agents.map(a => a.name));
  // Roots: the head, plus anyone whose manager does not exist (shown so they can be fixed).
  const roots = project.agents.filter(a => !a.reports_to || !names.has(a.reports_to));
  return (
    <Card>
      <CardContent>
        <SectionTitle>Org chart</SectionTitle>
        {project.problem && (
          <Alert severity="warning" sx={{ my: 1 }}>This project cannot run yet: {project.problem}</Alert>
        )}
        <List dense disablePadding sx={{ my: 1 }}>
          {roots.map(a => (
            <OrgNode key={a.name} agent={a} agents={project.agents} depth={0}
              selected={selected} onSelect={onSelect} />
          ))}
        </List>
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }} useFlexGap>
          <Button variant="contained" startIcon={<AddIcon />} onClick={onNew}>New worker</Button>
          <Button variant="outlined" startIcon={<LibraryIcon />} onClick={onLibrary}>From library</Button>
          <Button variant="outlined" startIcon={<GroupAddIcon />} onClick={onTeam}>Add team</Button>
        </Stack>
      </CardContent>
    </Card>
  );
}

// ---------- project settings ----------

function Settings({ project, backends, reload, onDeleted, notify, fail }) {
  const [deleting, setDeleting] = useState(false);
  const [form, setForm] = useState(project.settings);
  // Compare by content: the project is fetched again whenever a run changes, and
  // that must not wipe what is being typed here.
  const saved = JSON.stringify(project.settings);
  useEffect(() => setForm(JSON.parse(saved)), [project.name, saved]);
  const set = key => e => setForm({ ...form, [key]: e.target.value });
  const backend = backends.find(b => b.name === form.backend);

  const remove = async () => {
    setDeleting(false);
    try {
      await api('DELETE', '/projects/' + project.name);
      onDeleted(project.name);
    } catch (err) { fail(err); }
  };

  const save = async event => {
    event.preventDefault();
    try {
      await api('PUT', '/projects/' + project.name, form);
      await reload();
      notify('Settings saved');
    } catch (err) { fail(err); }
  };

  return (
    <Card>
      <CardContent component="form" onSubmit={save} autoComplete="off">
        <SectionTitle>Project settings</SectionTitle>
        <Stack spacing={2.5} sx={{ mt: 1.5 }}>
          <TextField label="Workspace folder" value={form.workspace} onChange={set('workspace')}
            placeholder="Empty = the project's own folder"
            helperText={'Where the team works; files stay between runs. Now using: ' + project.workspace} />
          <Stack direction="row" spacing={2}>
            <TextField label="Budget per run ($)" type="number" value={form.budget_usd}
              onChange={set('budget_usd')} helperText="0 = no limit"
              slotProps={{ htmlInput: { min: 0, step: 0.5 } }} />
            <TextField label="Call limit per run" type="number" value={form.max_calls}
              onChange={set('max_calls')} helperText="Calls to the agent program"
              slotProps={{ htmlInput: { min: 1, max: 500, step: 1 } }} />
          </Stack>
          <Stack direction="row" spacing={2}>
            <TextField select label="Runs on" value={form.backend} onChange={set('backend')}
              helperText="For workers that do not choose">
              {backends.map(b => <MenuItem key={b.name} value={b.name}>{backendLabel(b)}</MenuItem>)}
            </TextField>
            <Autocomplete freeSolo fullWidth options={backend?.models || []} inputValue={form.model}
              onInputChange={(_, value) => setForm({ ...form, model: value })}
              renderInput={params => (
                <TextField {...params} label="Default model" helperText="Empty = the program's own" />
              )} />
          </Stack>
          {backend && <FormHelperText sx={{ mt: '0 !important' }}>{backend.label}: {backend.note}</FormHelperText>}
          <Stack direction="row" spacing={2} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
            <Button type="submit" variant="outlined" startIcon={<SaveIcon />}>Save settings</Button>
            <Typography variant="body2" color="text.secondary">
              Spent so far: {money(project.total_cost)}
            </Typography>
          </Stack>
          <Divider />
          <Stack direction="row" spacing={1} sx={{ justifyContent: 'space-between' }}>
            <Button size="small" startIcon={<DownloadIcon />} component="a"
              href={`/api/projects/${project.name}/export`}>Export team</Button>
            <Button size="small" color="error" startIcon={<DeleteIcon />}
              onClick={() => setDeleting(true)}>Delete project</Button>
          </Stack>
        </Stack>
      </CardContent>
      <Dialog open={deleting} onClose={() => setDeleting(false)}>
        <DialogTitle>Delete project {project.name}?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Its team and run history are deleted for good. The files the team made are kept,
            in {project.workspace}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleting(false)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={remove}>Delete project</Button>
        </DialogActions>
      </Dialog>
    </Card>
  );
}

// ---------- worker form ----------

function WorkerForm({ project, backends, servers, editing, draft, onSaved, onDuplicate, onDeleted, onSaveTeam, notify, fail }) {
  const original = project.agents.find(a => a.name === editing);
  const isNew = !original;
  const head = project.agents.find(a => !a.reports_to);

  const start = useMemo(() => {
    const a = original || draft || BLANK;
    const bosses = project.agents.filter(b => b.name !== a.name).map(b => b.name);
    // A new worker most often joins the head's team, or its original's manager when duplicated.
    const boss = isNew
      ? (bosses.includes(a.reports_to) ? a.reports_to : head?.name || '')
      : a.reports_to || '';
    return { ...a, reports_to: boss, model: a.model || '', backend: a.backend || '',
             allow: (a.allow || []).join(', ') };
  }, [editing, draft]); // eslint-disable-line react-hooks/exhaustive-deps

  const [form, setForm] = useState(start);
  const [renaming, setRenaming] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => setForm(start), [start]);

  const set = key => e => setForm({ ...form, [key]: e.target.value });
  const tools = new Set(form.tools ? form.tools.split(',') : []);
  const toggleTool = tool => {
    tools.has(tool) ? tools.delete(tool) : tools.add(tool);
    setForm({ ...form, tools: TOOLS.filter(t => tools.has(t)).join(',') });
  };
  // The ones there are, plus any this worker names that no longer exist, so they can be unticked.
  const mcpNames = [...new Set([...servers.map(m => m.name), ...form.mcp])];
  const toggleMcp = name => setForm({ ...form, mcp:
    form.mcp.includes(name) ? form.mcp.filter(m => m !== name) : [...form.mcp, name] });
  const projectBackend = backends.find(b => b.name === project.settings.backend);
  const backend = backends.find(b => b.name === (form.backend || project.settings.backend));
  const fields = () => ({ ...form, name: undefined });
  const agentUrl = name => `/projects/${project.name}/agents/${encodeURIComponent(name)}`;

  const save = async event => {
    event.preventDefault();
    const name = form.name.trim();
    if (isNew && project.agents.some(a => a.name === name))
      return fail(new Error('A worker named ' + name + ' already exists.'));
    try {
      await api('PUT', agentUrl(name), fields());
      await onSaved(name);
      notify('Worker ' + name + ' saved');
    } catch (err) { fail(err); }
  };

  const rename = async () => {
    const name = renaming.trim();
    setRenaming(null);
    if (!name || name === editing) return;
    try {
      await api('POST', agentUrl(editing) + '/rename', { name });
      await onSaved(name);
      notify('Renamed. Workers reporting to it were updated.');
    } catch (err) { fail(err); }
  };

  const saveToLibrary = async () => {
    try {
      await api('PUT', '/library/' + encodeURIComponent(form.name.trim()), fields());
      notify('Saved to the library. Any project can now add it.');
    } catch (err) { fail(err); }
  };

  const remove = async () => {
    setConfirmDelete(false);
    try {
      await api('DELETE', agentUrl(editing));
      await onDeleted();
      notify('Worker ' + editing + ' deleted');
    } catch (err) { fail(err); }
  };

  return (
    <Card>
      <CardContent component="form" onSubmit={save} autoComplete="off">
        <SectionTitle>{isNew ? 'New worker' : 'Edit worker'}</SectionTitle>
        <Typography variant="h6" sx={{ mb: 2 }}>{isNew ? 'A new team member' : original.name}</Typography>

        <Stack spacing={2.5}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField label="Name" value={form.name} onChange={set('name')} disabled={!isNew}
              placeholder="designer" helperText="Short id, e.g. for its manager to address it" />
            <TextField label="Title" value={form.title} onChange={set('title')}
              placeholder="Product Designer" helperText="The job title others see" />
          </Stack>
          <TextField label="What it does" value={form.description} onChange={set('description')}
            helperText="One line. Its manager reads this to decide who gets a task." />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField select label="Reports to" value={form.reports_to} onChange={set('reports_to')}
              slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
              <MenuItem value="">Nobody (head of the team)</MenuItem>
              {project.agents.filter(b => b.name !== editing).map(b => (
                <MenuItem key={b.name} value={b.name}>{b.name} ({b.title})</MenuItem>
              ))}
            </TextField>
            <TextField select label="Runs on" value={form.backend} onChange={set('backend')}
              slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
              <MenuItem value="">Project default{projectBackend ? ` (${projectBackend.label})` : ''}</MenuItem>
              {backends.map(b => <MenuItem key={b.name} value={b.name}>{backendLabel(b)}</MenuItem>)}
            </TextField>
            <Autocomplete freeSolo fullWidth options={backend?.models || []} inputValue={form.model}
              onInputChange={(_, value) => setForm(f => ({ ...f, model: value }))}
              renderInput={params => <TextField {...params} label="Model" placeholder="Default" />} />
          </Stack>
          {backend && <FormHelperText sx={{ mt: '4px !important' }}>{backend.label}: {backend.note}</FormHelperText>}

          <Box>
            <Typography variant="subtitle2">Tools</Typography>
            <FormHelperText>What it can do in the workspace. None means it can only think and delegate.</FormHelperText>
            <FormGroup row>
              {TOOLS.map(tool => (
                <FormControlLabel key={tool} label={tool}
                  control={<Checkbox size="small" checked={tools.has(tool)} onChange={() => toggleTool(tool)} />} />
              ))}
            </FormGroup>
          </Box>
          <Box>
            <Typography variant="subtitle2">MCP servers</Typography>
            <FormHelperText>
              {mcpNames.length ? 'Outside tools. The worker may use every tool of the ones you tick, without asking.'
                : 'Outside tools, such as a browser or GitHub. Add them on the MCP servers tab first.'}
            </FormHelperText>
            <FormGroup row>
              {mcpNames.map(name => (
                <FormControlLabel key={name}
                  label={servers.some(m => m.name === name) ? name : name + ' (does not exist)'}
                  control={<Checkbox size="small" checked={form.mcp.includes(name)} onChange={() => toggleMcp(name)} />} />
              ))}
            </FormGroup>
          </Box>
          <TextField label="Team folder" value={form.folder} onChange={set('folder')} placeholder="backend"
            helperText="For a team lead: it and everyone below it create and change files only in this folder of the workspace, and in docs/. Empty = same as its manager. Enforced for the file tools of Claude Code; for commands and other programs it is an instruction." />
          <TextField label="Allowed commands" value={form.allow} onChange={set('allow')}
            placeholder="Bash(python *), Bash(node *)"
            helperText="Needed for Bash, WebSearch and WebFetch: what is not listed is refused. Comma-separated, such as Bash(python *), WebSearch, WebFetch." />

          <FormControlLabel
            control={<Switch checked={!!form.approval}
              onChange={e => setForm({ ...form, approval: e.target.checked })} />}
            label={
              <Box>
                <Typography>Needs my approval</Typography>
                <FormHelperText sx={{ m: 0 }}>
                  Each result this worker reports is held until you approve it or send it back with comments.
                </FormHelperText>
              </Box>
            } />

          <TextField label="Role" value={form.role} onChange={set('role')} multiline minRows={8}
            helperText="Plain English: how this worker should think and work, and what it must not do." />

          <Divider />
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }} useFlexGap>
            <Button type="submit" variant="contained" startIcon={<SaveIcon />}>Save</Button>
            {!isNew && (
              <>
                <Button startIcon={<CopyIcon />} onClick={() => onDuplicate({
                  ...form, allow: original.allow, name: original.name + '_2' })}>Duplicate</Button>
                <Button startIcon={<EditIcon />} onClick={() => setRenaming(editing)}>Rename</Button>
              </>
            )}
            <Button startIcon={<BookmarkIcon />} onClick={saveToLibrary}>Save to library</Button>
            {!isNew && project.agents.some(a => a.reports_to === editing) && (
              <Button startIcon={<GroupAddIcon />} onClick={() => onSaveTeam(editing)}>Save as team</Button>
            )}
            {!isNew && (
              <Button color="error" startIcon={<DeleteIcon />} sx={{ ml: 'auto' }}
                onClick={() => setConfirmDelete(true)}>Delete</Button>
            )}
          </Stack>
        </Stack>
      </CardContent>

      <Dialog open={renaming !== null} onClose={() => setRenaming(null)} fullWidth maxWidth="xs">
        <DialogTitle>Rename {editing}</DialogTitle>
        <DialogContent>
          <TextField autoFocus sx={{ mt: 1 }} label="New name" value={renaming || ''}
            onChange={e => setRenaming(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && rename()} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRenaming(null)}>Cancel</Button>
          <Button variant="contained" onClick={rename}>Rename</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={confirmDelete} onClose={() => setConfirmDelete(false)}>
        <DialogTitle>Delete {editing}?</DialogTitle>
        <DialogContent>
          <DialogContentText>The worker is removed from this project.</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmDelete(false)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={remove}>Delete</Button>
        </DialogActions>
      </Dialog>
    </Card>
  );
}

// ---------- worker library ----------

function LibraryDialog({ open, onClose, onUse, fail }) {
  const [workers, setWorkers] = useState([]);
  const [picked, setPicked] = useState(0);
  const load = () => api('GET', '/library').then(list => { setWorkers(list); setPicked(0); }).catch(fail);
  useEffect(() => { if (open) load(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const worker = workers[picked];

  const remove = async () => {
    try { await api('DELETE', '/library/' + worker.name); await load(); } catch (err) { fail(err); }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Add a worker from the library</DialogTitle>
      <DialogContent>
        <List dense sx={{ maxHeight: 360, overflow: 'auto' }}>
          {workers.map((w, i) => (
            <ListItemButton key={w.source + '/' + w.name} selected={i === picked}
              onClick={() => setPicked(i)} sx={{ borderRadius: 2 }}>
              <ListItemText primary={`${w.name} · ${w.title}`} secondary={w.description} />
              <Chip size="small" variant="outlined" label={w.source}
                color={w.source === 'library' ? 'primary' : 'default'} />
            </ListItemButton>
          ))}
        </List>
        {!workers.length && <Typography color="text.secondary">The library is empty.</Typography>}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {worker?.source === 'library' && (
          <Button color="error" onClick={remove} sx={{ mr: 'auto' }}>Remove from library</Button>
        )}
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!worker} onClick={() => onUse(worker)}>Use this worker</Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------- the tab ----------

export default function TeamTab({ project, projects, backends, servers, reload, onDeleted, notify, fail }) {
  const [editing, setEditing] = useState(null); // name of the worker in the form, or null for a new one
  const [draft, setDraft] = useState(null); // prefill for a new worker (duplicate / from library)
  const [library, setLibrary] = useState(false);
  const [addingTeam, setAddingTeam] = useState(false);
  const [savingTeam, setSavingTeam] = useState(null); // name of its lead

  // Forget the selection when another project is opened.
  useEffect(() => { setEditing(null); setDraft(null); }, [project.name]);

  const select = name => { setDraft(null); setEditing(name); };
  const startNew = prefill => { setEditing(null); setDraft(prefill ? { ...prefill } : { ...BLANK }); };

  const useFromLibrary = worker => {
    let name = worker.name;
    while (project.agents.some(a => a.name === name)) name += '_2';
    setLibrary(false);
    startNew({ ...worker, name, reports_to: '' });
    notify('Copied from ' + worker.source + '. Choose who it reports to, then Save.', 'info');
  };

  return (
    <Box sx={{ display: 'grid', gap: 3, alignItems: 'start',
               gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(320px, 400px) minmax(0, 1fr)' } }}>
      <Stack spacing={3}>
        <OrgChart project={project} selected={editing} onSelect={select}
          onNew={() => startNew(null)} onLibrary={() => setLibrary(true)}
          onTeam={() => setAddingTeam(true)} />
        <Links project={project} projects={projects} reload={reload} notify={notify} />
        <Settings project={project} backends={backends} reload={reload} onDeleted={onDeleted} notify={notify} fail={fail} />
      </Stack>
      <WorkerForm project={project} backends={backends} servers={servers} editing={editing} draft={draft}
        notify={notify} fail={fail}
        onSaved={async name => { await reload(); select(name); }}
        onDuplicate={copy => { startNew(copy); notify('This is a copy. Change the name if you like, then Save.', 'info'); }}
        onSaveTeam={setSavingTeam}
        onDeleted={async () => { await reload(); startNew(null); }} />
      <LibraryDialog open={library} onClose={() => setLibrary(false)} onUse={useFromLibrary} fail={fail} />
      <AddTeamDialog open={addingTeam} project={project} onClose={() => setAddingTeam(false)}
        onAdded={async lead => { setAddingTeam(false); await reload().catch(fail); select(lead); notify('Team added. Its lead is ' + lead + '.'); }} />
      <SaveTeamDialog lead={savingTeam} project={project} onClose={() => setSavingTeam(null)}
        onSaved={name => { setSavingTeam(null); notify('Team ' + name + ' saved. Any project can now add it.'); }} />
    </Box>
  );
}
