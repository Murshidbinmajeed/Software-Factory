import React, { useEffect, useMemo, useState } from 'react';
import {
  BookmarkPlusIcon, CopyIcon, LibraryIcon, PencilLineIcon, PlusIcon, SaveIcon, Trash2Icon, UserPlusIcon, UsersIcon,
} from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

import { api } from './api.js';
import OrgTree from './OrgTree.jsx';
import { Confirm, Field, MenuButton, Modal, Notice, Pick, ROW } from './parts.jsx';
import { AddTeamDialog, SaveTeamDialog } from './TeamsDialog.jsx';
import WorkerFields, { BLANK, toForm } from './WorkerFields.jsx';

// ---------- org chart ----------

function OrgChart({ project, selected, onSelect, onNew, onLibrary, onTeam }) {
  return (
    <Card>
      <CardContent className="grid gap-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-medium">Team <span className="text-muted-foreground">({project.agents.length})</span></h2>
          <MenuButton label="Add" icon={PlusIcon} size="sm" items={[
            ['Worker from the library', LibraryIcon, onLibrary],
            ['Team from the library', UsersIcon, onTeam],
            ['New worker', UserPlusIcon, onNew],
          ]} />
        </div>
        {project.problem && <Notice tone="warning">This project cannot run yet: {project.problem}</Notice>}
        {project.agents.length > 0
          ? <OrgTree agents={project.agents} selected={selected} onSelect={onSelect} />
          : <p className="text-muted-foreground">No workers yet. Add workers or a team from the library, or make a new worker.</p>}
      </CardContent>
    </Card>
  );
}

// ---------- worker form ----------

function WorkerForm({ project, backends, servers, skills, editing, draft, onSaved, onDuplicate, onDeleted, onSaveTeam, notify, fail }) {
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
    return { ...toForm(a), reports_to: boss };
  }, [editing, draft]); // eslint-disable-line react-hooks/exhaustive-deps

  const [form, setForm] = useState(start);
  const [renaming, setRenaming] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => setForm(start), [start]);

  const set = key => e => setForm({ ...form, [key]: e.target.value });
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

  const actions = [['Save to library', BookmarkPlusIcon, saveToLibrary]];
  if (!isNew) {
    actions.unshift(
      ['Duplicate', CopyIcon, () => onDuplicate({ ...form, allow: original.allow, name: original.name + '_2' })],
      ['Rename', PencilLineIcon, () => setRenaming(editing)]);
    if (project.agents.some(a => a.reports_to === editing))
      actions.push(['Save as team', UsersIcon, () => onSaveTeam(editing)]);
  }

  return (
    <Card>
      <CardContent>
        <form className="grid gap-5" onSubmit={save} autoComplete="off">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h2 className="truncate text-base font-semibold">{isNew ? 'New worker' : original.name}</h2>
              <p className="truncate text-muted-foreground">{isNew ? 'Fill this in, then Save.' : original.title}</p>
            </div>
            <MenuButton label="More" variant="outline" size="sm" items={actions} />
          </div>

          <div className={cn('grid gap-4', isNew ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
            {isNew && (
              <Field label="Name" hint="Short id, e.g. for its manager to address it">
                <Input value={form.name} onChange={set('name')} placeholder="designer" />
              </Field>
            )}
            <Field label="Title" hint="The job title others see">
              <Input value={form.title} onChange={set('title')} placeholder="Product Designer" />
            </Field>
            <Field label="Reports to">
              <Pick value={form.reports_to} onChange={value => setForm({ ...form, reports_to: value })} options={[
                ['', 'Nobody (head of the team)'],
                ...project.agents.filter(b => b.name !== editing).map(b => [b.name, `${b.name} (${b.title})`]),
              ]} />
            </Field>
          </div>

          <WorkerFields form={form} setForm={setForm} backends={backends} servers={servers} skills={skills}
            settings={project.settings} formKey={editing || 'new'} />

          <div className="flex justify-between gap-2">
            <Button type="submit"><SaveIcon data-icon="inline-start" />Save</Button>
            {!isNew && (
              <Button variant="destructive" onClick={() => setConfirmDelete(true)}>
                <Trash2Icon data-icon="inline-start" />Delete
              </Button>
            )}
          </div>
        </form>
      </CardContent>

      <Modal open={renaming !== null} onClose={() => setRenaming(null)} size="sm" title={'Rename ' + editing}
        onSubmit={rename}
        footer={<>
          <Button variant="outline" onClick={() => setRenaming(null)}>Cancel</Button>
          <Button type="submit">Rename</Button>
        </>}>
        <Field label="New name">
          <Input autoFocus value={renaming || ''} onChange={e => setRenaming(e.target.value)} />
        </Field>
      </Modal>

      <Confirm open={confirmDelete} title={`Delete ${editing}?`} action="Delete"
        onConfirm={remove} onClose={() => setConfirmDelete(false)}>
        The worker is removed from this project. A copy in the library is not touched.
      </Confirm>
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

  return (
    <Modal open={open} onClose={onClose} title="Add a worker from the library"
      about="The project gets its own copy. Make and change library workers on the Library tab."
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button disabled={!worker} onClick={() => onUse(worker)}>Use this worker</Button>
      </>}>
      <div className="max-h-96 overflow-auto">
        {workers.map((w, i) => (
          <button type="button" key={w.source + '/' + w.name} aria-current={i === picked}
            onClick={() => setPicked(i)} className={ROW}>
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{w.name} · {w.title}</span>
              <span className="block text-muted-foreground">{w.description}</span>
            </span>
            <Badge variant={w.source === 'library' ? 'default' : 'outline'}>{w.source === 'library' ? 'yours' : w.source}</Badge>
          </button>
        ))}
        {!workers.length && <p className="text-muted-foreground">The library is empty.</p>}
      </div>
    </Modal>
  );
}

// ---------- the tab ----------

export default function TeamTab({ project, backends, servers, skills, reload, notify, fail }) {
  const headName = () => project.agents.find(a => !a.reports_to)?.name || null;
  const [editing, setEditing] = useState(headName); // name of the worker in the form
  const [draft, setDraft] = useState(null); // a new worker being filled in (blank, duplicate or from the library)
  const [library, setLibrary] = useState(false);
  const [addingTeam, setAddingTeam] = useState(false);
  const [savingTeam, setSavingTeam] = useState(null); // name of its lead

  // Another project was opened: start at its head.
  useEffect(() => { setEditing(headName()); setDraft(null); }, [project.name]); // eslint-disable-line react-hooks/exhaustive-deps

  // The worker in the form is gone (deleted elsewhere), or none was picked and there is one now.
  useEffect(() => {
    if (draft) return;
    if (!project.agents.some(a => a.name === editing)) setEditing(headName());
  }, [project.agents]); // eslint-disable-line react-hooks/exhaustive-deps

  const select = name => { setDraft(null); setEditing(name); };
  const startNew = prefill => { setEditing(null); setDraft(prefill ? { ...prefill } : { ...BLANK }); };

  const useFromLibrary = worker => {
    let name = worker.name;
    while (project.agents.some(a => a.name === name)) name += '_2';
    setLibrary(false);
    startNew({ ...worker, name, reports_to: '' });
    notify('Copied from the library. Choose who it reports to, then Save.', 'info');
  };

  return (
    <div className="grid items-start gap-6 md:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]">
      <OrgChart project={project} selected={editing} onSelect={select}
        onNew={() => startNew(null)} onLibrary={() => setLibrary(true)}
        onTeam={() => setAddingTeam(true)} />
      {editing || draft ? (
        <WorkerForm project={project} backends={backends} servers={servers} skills={skills} editing={editing} draft={draft}
          notify={notify} fail={fail}
          onSaved={async name => { await reload(); select(name); }}
          onDuplicate={copy => { startNew(copy); notify('This is a copy. Change the name if you like, then Save.', 'info'); }}
          onSaveTeam={setSavingTeam}
          onDeleted={async () => { await reload(); select(null); }} />
      ) : (
        <Card>
          <CardContent>
            <p className="text-muted-foreground">Pick a worker to see and change it, or add one.</p>
          </CardContent>
        </Card>
      )}
      <LibraryDialog open={library} onClose={() => setLibrary(false)} onUse={useFromLibrary} fail={fail} />
      <AddTeamDialog open={addingTeam} project={project} onClose={() => setAddingTeam(false)}
        onAdded={async lead => { setAddingTeam(false); await reload().catch(fail); select(lead); notify('Team added. Its lead is ' + lead + '.'); }} />
      <SaveTeamDialog lead={savingTeam} project={project} onClose={() => setSavingTeam(null)}
        onSaved={name => { setSavingTeam(null); notify('Team ' + name + ' saved. Any project can now add it.'); }} />
    </div>
  );
}
