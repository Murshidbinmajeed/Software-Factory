import React, { useCallback, useEffect, useState } from 'react';
import { FolderInputIcon, PencilIcon, PlusIcon, SaveIcon, Trash2Icon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

import { api } from './api.js';
import OrgTree from './OrgTree.jsx';
import { Confirm, Field, Hint, Modal, Notice, PageTitle, Pick, ROW } from './parts.jsx';
import WorkerFields, { BLANK, toForm } from './WorkerFields.jsx';

// The library: workers and teams that belong to no project. A project is given
// copies of them, so it can be changed afterwards without changing the library.

const mine = item => item.source === 'library';
const keyOf = item => item.source + '/' + item.name;
const matches = (item, text) => !text.trim()
  || [item.name, item.title, item.description, item.about].some(v => (v || '').toLowerCase().includes(text.trim().toLowerCase()));

function SourceBadge({ item }) {
  return mine(item) ? <Badge>yours</Badge> : <Badge variant="outline">{item.source === 'shipped' ? 'ready-made' : item.source}</Badge>;
}

// ---------- give a worker or a team to a project ----------

// `what` is {worker} or {team}. The project gets a copy.
function AssignDialog({ what, projects, onClose, onDone }) {
  const [project, setProject] = useState(projects[0] || '');
  const [agents, setAgents] = useState(null); // the workers of that project
  const [under, setUnder] = useState('');
  const [error, setError] = useState('');
  const name = what.worker?.name || what.team.name;

  useEffect(() => {
    if (!project) return;
    setAgents(null); setError('');
    api('GET', '/projects/' + project).then(view => {
      setAgents(view.agents);
      setUnder(view.agents.find(a => !a.reports_to)?.name || '');
    }).catch(err => setError(err.message));
  }, [project]);

  const add = async () => {
    try {
      if (what.team) {
        const { lead } = await api('POST', `/projects/${project}/teams`, { team: what.team.name, source: what.team.source, under });
        return onDone(project, `Team ${name} added to ${project}. Its lead there is ${lead}.`);
      }
      let as = name; // a name that is free in that project
      for (let n = 2; agents.some(a => a.name === as); n += 1) as = `${name}_${n}`;
      await api('PUT', `/projects/${project}/agents/${encodeURIComponent(as)}`, { ...what.worker, name: undefined, source: undefined, reports_to: under });
      onDone(project, `Worker ${name} added to ${project}` + (as === name ? '.' : ` as ${as}.`));
    } catch (err) { setError(err.message); }
  };

  return (
    <Modal onClose={onClose} onSubmit={add} title={`Add ${name} to a project`}
      about="The project gets its own copy. Changing it there does not change the library, and the other way round."
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={!project || !agents}>{what.team ? 'Add team' : 'Add worker'}</Button>
      </>}>
      {projects.length > 0 ? (
        <Field label="Project">
          <Pick value={project} onChange={setProject} options={projects.map(p => [p, p])} />
        </Field>
      ) : <Notice>There is no project yet. Create one on the Projects tab.</Notice>}
      {agents?.length > 0 && (
        <Field label={what.team ? 'Its lead reports to' : 'Reports to'}>
          <Pick value={under} onChange={setUnder} options={agents.map(a => [a.name, `${a.name} (${a.title})`])} />
        </Field>
      )}
      {agents?.length === 0 && (
        <Notice>This project has no workers yet, so {what.team ? "the team's lead" : 'this worker'} becomes its head.</Notice>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </Modal>
  );
}

// ---------- workers ----------

function WorkerEditor({ worker, isNew, names, backends, servers, skills, onSaved, onDeleted, onAssign, fail }) {
  const [form, setForm] = useState(() => toForm(worker));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const own = !isNew && mine(worker);

  const save = async event => {
    event.preventDefault();
    const name = form.name.trim();
    if (isNew && names.includes(name)) return fail(new Error('You already have a library worker named ' + name + '.'));
    try {
      await api('PUT', '/library/' + encodeURIComponent(name), { ...form, name: undefined, source: undefined });
      await onSaved(name);
    } catch (err) { fail(err); }
  };

  const remove = async () => {
    setConfirmDelete(false);
    try { await api('DELETE', '/library/' + encodeURIComponent(worker.name)); await onDeleted(worker.name); }
    catch (err) { fail(err); }
  };

  return (
    <Card>
      <CardContent>
        <form className="grid gap-5" onSubmit={save} autoComplete="off">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h3 className="truncate text-base font-semibold">{isNew ? 'New worker' : worker.name}</h3>
              <p className="text-muted-foreground">
                {isNew ? 'Fill this in, then Save. It can then be added to any project.'
                  : own ? worker.title
                    : `Ready-made, from ${worker.source}. Saving keeps your own copy under this name.`}
              </p>
            </div>
            {!isNew && (
              <Button variant="outline" size="sm" onClick={() => onAssign({ ...form, name: worker.name })}>
                <FolderInputIcon data-icon="inline-start" />Add to a project
              </Button>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" hint="Short id: letters, digits, - and _">
              <Input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="market_analyst"
                disabled={!isNew} />
            </Field>
            <Field label="Title" hint="The job title others see">
              <Input value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="Market Analyst" />
            </Field>
          </div>

          <WorkerFields form={form} setForm={setForm} backends={backends} servers={servers} skills={skills}
            formKey={isNew ? 'new' : keyOf(worker)} />

          <div className="flex justify-between gap-2">
            <Button type="submit"><SaveIcon data-icon="inline-start" />{isNew || own ? 'Save' : 'Save as my own'}</Button>
            {own && (
              <Button variant="destructive" onClick={() => setConfirmDelete(true)}>
                <Trash2Icon data-icon="inline-start" />Delete
              </Button>
            )}
          </div>
        </form>
      </CardContent>
      <Confirm open={confirmDelete} title={`Delete ${worker.name} from the library?`} action="Delete"
        onConfirm={remove} onClose={() => setConfirmDelete(false)}>
        Projects and teams that already have a copy of it keep theirs.
      </Confirm>
    </Card>
  );
}

function Workers({ workers, reload, projects, backends, servers, skills, onAssign, notify, fail }) {
  const [open, setOpen] = useState(null); // key of the worker in the form, or 'new'
  const [search, setSearch] = useState('');
  const shown = workers.filter(w => matches(w, search));
  const worker = workers.find(w => keyOf(w) === open);
  useEffect(() => { if (open === null && workers.length) setOpen(keyOf(workers[0])); }, [workers]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="grid items-start gap-6 md:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]">
      <Card>
        <CardContent className="grid gap-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-medium">Workers <span className="text-muted-foreground">({workers.length})</span></h3>
            <Button size="sm" onClick={() => setOpen('new')}><PlusIcon data-icon="inline-start" />New worker</Button>
          </div>
          <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by name, title or what it does"
            aria-label="Search workers" />
          <div className="max-h-[32rem] overflow-auto">
            {shown.map(w => (
              <button type="button" key={keyOf(w)} aria-current={keyOf(w) === open} onClick={() => setOpen(keyOf(w))} className={ROW}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{w.name}</span>
                  <span className="block truncate text-muted-foreground">{w.title}</span>
                </span>
                <SourceBadge item={w} />
              </button>
            ))}
            {!shown.length && <p className="text-muted-foreground">{workers.length ? 'Nothing matches.' : 'No workers yet.'}</p>}
          </div>
        </CardContent>
      </Card>

      {open === 'new' || worker ? (
        <WorkerEditor key={open} worker={worker || BLANK} isNew={open === 'new'}
          names={workers.filter(mine).map(w => w.name)} backends={backends} servers={servers} skills={skills}
          onAssign={onAssign} fail={fail}
          onSaved={async name => { await reload(); setOpen('library/' + name); notify('Worker ' + name + ' saved in the library'); }}
          onDeleted={async name => { setOpen(null); await reload(); notify('Worker ' + name + ' deleted from the library'); }} />
      ) : (
        <Card><CardContent><p className="text-muted-foreground">Pick a worker to see and change it, or make a new one.</p></CardContent></Card>
      )}
    </div>
  );
}

// ---------- teams ----------

// Puts a team together from library workers: who is in it and who reports to whom.
function TeamBuilder({ team, isNew, names, workers, onClose, onSaved }) {
  const [name, setName] = useState(team.name);
  const [about, setAbout] = useState(team.about || '');
  const [members, setMembers] = useState(() => team.agents.map(a => ({ ...a, reports_to: a.reports_to || '' })));
  const [error, setError] = useState('');
  const free = workers.filter(w => !members.some(m => m.name === w.name));
  const lead = members.find(m => !m.reports_to);

  const add = key => {
    const w = free.find(f => keyOf(f) === key);
    if (!w) return;
    const { source, ...fields } = w; // eslint-disable-line no-unused-vars
    setMembers([...members, { ...fields, reports_to: lead ? lead.name : '' }]); // the first one is the lead
  };
  const remove = gone => setMembers(members.filter(m => m.name !== gone)
    .map(m => (m.reports_to === gone ? { ...m, reports_to: '' } : m)));
  const move = (who, boss) => setMembers(members.map(m => (m.name === who ? { ...m, reports_to: boss } : m)));

  const save = async () => {
    const id = name.trim();
    if (!id) return setError('Give the team a name.');
    if (isNew && names.includes(id)) return setError('You already have a team named ' + id + '.');
    try {
      await api('PUT', '/teams/' + encodeURIComponent(id), { about, workers: members });
      await onSaved(id);
    } catch (err) { setError(err.message); }
  };

  return (
    <Modal onClose={onClose} onSubmit={save} size="lg" title={isNew ? 'New team' : 'Edit team ' + team.name}
      about="A team is a lead and the workers below it. Its workers are copies of library workers, kept with the team."
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit">Save team</Button>
      </>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Team name" hint="Short id: letters, digits, - and _">
          <Input autoFocus={isNew} value={name} onChange={e => setName(e.target.value)} placeholder="market-research" disabled={!isNew} />
        </Field>
        <Field label="What it is for">
          <Input value={about} onChange={e => setAbout(e.target.value)} placeholder="Researches a market and reports findings" />
        </Field>
      </div>

      <div className="grid gap-2">
        <div>
          <p className="font-medium">Workers in the team <span className="text-muted-foreground">({members.length})</span></p>
          <Hint>Exactly one, the lead, reports to nobody. When the team joins a project, the lead reports to someone there.</Hint>
        </div>
        {members.map(m => (
          <div key={m.name} className="grid items-center gap-2 rounded-lg border p-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
            <div className="min-w-0">
              <p className="truncate font-medium">{m.name}</p>
              <p className="truncate text-muted-foreground">{m.title}</p>
            </div>
            <Pick value={m.reports_to} onChange={boss => move(m.name, boss)} options={[
              ['', 'Nobody (lead of the team)'],
              ...members.filter(o => o.name !== m.name).map(o => [o.name, 'Reports to ' + o.name]),
            ]} />
            <Button variant="ghost" size="icon" aria-label={'Remove ' + m.name} onClick={() => remove(m.name)}><Trash2Icon /></Button>
          </div>
        ))}
        {free.length > 0
          ? <Pick key={members.length} value="" onChange={add} placeholder="Add a worker from the library…"
              options={free.map(w => [keyOf(w), `${w.name} · ${w.title} (${mine(w) ? 'yours' : w.source})`])} />
          : <Hint>Every library worker is already in this team. Make more on the Workers side of the library.</Hint>}
      </div>
      {error && <Notice tone="error">{error}</Notice>}
    </Modal>
  );
}

function Teams({ teams, workers, reload, onAssign, notify, fail }) {
  const [open, setOpen] = useState(null); // key of the team shown
  const [editing, setEditing] = useState(null); // {team, isNew} in the builder
  const [deleting, setDeleting] = useState(null);
  const [search, setSearch] = useState('');
  const shown = teams.filter(t => matches(t, search));
  const team = teams.find(t => keyOf(t) === open);
  const names = teams.filter(mine).map(t => t.name);
  useEffect(() => { if (!team && teams.length) setOpen(keyOf(teams[0])); }, [teams]); // eslint-disable-line react-hooks/exhaustive-deps

  const remove = async () => {
    setDeleting(null);
    try {
      await api('DELETE', '/teams/' + encodeURIComponent(deleting.name));
      await reload();
      notify('Team ' + deleting.name + ' deleted from the library');
    } catch (err) { fail(err); }
  };
  // A ready-made team cannot be changed: you change a copy of your own.
  const copyName = base => { let n = base; while (names.includes(n)) n += '-2'; return n; };

  return (
    <div className="grid items-start gap-6 md:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]">
      <Card>
        <CardContent className="grid gap-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-medium">Teams <span className="text-muted-foreground">({teams.length})</span></h3>
            <Button size="sm" onClick={() => setEditing({ team: { name: '', about: '', agents: [] }, isNew: true })}>
              <PlusIcon data-icon="inline-start" />New team
            </Button>
          </div>
          <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by name or purpose" aria-label="Search teams" />
          <div className="max-h-[32rem] overflow-auto">
            {shown.map(t => (
              <button type="button" key={keyOf(t)} aria-current={keyOf(t) === open} onClick={() => setOpen(keyOf(t))} className={ROW}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{t.name}</span>
                  <span className="line-clamp-2 text-muted-foreground">{t.about || `${t.agents.length} workers`}</span>
                </span>
                <SourceBadge item={t} />
              </button>
            ))}
            {!shown.length && <p className="text-muted-foreground">{teams.length ? 'Nothing matches.' : 'No teams yet.'}</p>}
          </div>
        </CardContent>
      </Card>

      {team ? (
        <Card>
          <CardContent className="grid gap-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-semibold">{team.name}</h3>
                <p className="text-muted-foreground">{team.about || 'No description'}</p>
              </div>
              <Button size="sm" onClick={() => onAssign(team)}><FolderInputIcon data-icon="inline-start" />Add to a project</Button>
            </div>
            <div>
              <p className="mb-1 text-xs font-medium text-muted-foreground">{team.agents.length} worker{team.agents.length === 1 ? '' : 's'}</p>
              <OrgTree agents={team.agents} />
            </div>
            <div className="flex justify-between gap-2">
              {mine(team) ? (
                <Button variant="outline" onClick={() => setEditing({ team, isNew: false })}>
                  <PencilIcon data-icon="inline-start" />Edit team
                </Button>
              ) : (
                <Button variant="outline" onClick={() => setEditing({ team: { ...team, name: copyName(team.name) }, isNew: true })}>
                  <PencilIcon data-icon="inline-start" />Make my own copy
                </Button>
              )}
              {mine(team) && (
                <Button variant="destructive" onClick={() => setDeleting(team)}><Trash2Icon data-icon="inline-start" />Delete</Button>
              )}
            </div>
          </CardContent>
        </Card>
      ) : (
        <Card><CardContent><p className="text-muted-foreground">Pick a team to see who is in it, or make a new one.</p></CardContent></Card>
      )}

      {editing && (
        <TeamBuilder team={editing.team} isNew={editing.isNew} names={names} workers={workers} onClose={() => setEditing(null)}
          onSaved={async name => { setEditing(null); await reload(); setOpen('library/' + name); notify('Team ' + name + ' saved in the library'); }} />
      )}
      <Confirm open={!!deleting} title={`Delete team ${deleting?.name} from the library?`} action="Delete team"
        onConfirm={remove} onClose={() => setDeleting(null)}>
        Projects that already have a copy of it keep their workers.
      </Confirm>
    </div>
  );
}

// ---------- the tab ----------

export default function LibraryTab({ projects, backends, servers, skills, onAssigned, notify, fail }) {
  const [pane, setPane] = useState('workers');
  const [workers, setWorkers] = useState([]);
  const [teams, setTeams] = useState([]);
  const [assigning, setAssigning] = useState(null); // {worker} or {team}

  const loadWorkers = useCallback(() => api('GET', '/library').then(setWorkers).catch(fail), [fail]);
  const loadTeams = useCallback(() => api('GET', '/teams').then(setTeams).catch(fail), [fail]);
  useEffect(() => { loadWorkers(); loadTeams(); }, [loadWorkers, loadTeams]);

  return (
    <div className="grid gap-6">
      <PageTitle title="Library"
        about="Workers and teams you keep ready, apart from any project. Add them to a project when it needs them: first a research team, later a software team, without writing a worker again.">
        <Tabs value={pane} onValueChange={setPane}>
          <TabsList>
            <TabsTrigger value="workers" className="px-3">Workers</TabsTrigger>
            <TabsTrigger value="teams" className="px-3">Teams</TabsTrigger>
          </TabsList>
        </Tabs>
      </PageTitle>

      {pane === 'workers'
        ? <Workers workers={workers} reload={loadWorkers} projects={projects} backends={backends} servers={servers} skills={skills}
            onAssign={worker => setAssigning({ worker })} notify={notify} fail={fail} />
        : <Teams teams={teams} workers={workers} reload={loadTeams} onAssign={team => setAssigning({ team })} notify={notify} fail={fail} />}

      {assigning && (
        <AssignDialog what={assigning} projects={projects} onClose={() => setAssigning(null)}
          onDone={(project, text) => { setAssigning(null); onAssigned(project); notify(text); }} />
      )}
    </div>
  );
}
