import React, { useEffect, useRef, useState } from 'react';
import { FileUpIcon, FolderOpenIcon, PencilIcon, PlusIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

import { api } from './api.js';
import { Confirm, Field, MenuButton, Modal, Notice, PageTitle, ROW } from './parts.jsx';

const BLANK = { name: '', description: '', body: '' };

// ---------- one skill: write, edit, or check what a file gave ----------

function SkillDialog({ skill, isNew, names, onClose, onSaved }) {
  const [form, setForm] = useState(skill);
  const [error, setError] = useState(null);
  const set = key => e => setForm({ ...form, [key]: e.target.value });

  const save = async () => {
    const name = form.name.trim();
    if (!name) return setError('Give the skill a name.');
    if (isNew && names.includes(name)) return setError('A skill named ' + name + ' already exists.');
    try {
      await api('PUT', '/skills/' + encodeURIComponent(name), { description: form.description, body: form.body });
      await onSaved(name);
    } catch (err) { setError(err.message); }
  };

  return (
    <Modal onClose={onClose} onSubmit={save} size="lg" title={isNew ? 'New skill' : 'Edit ' + skill.name}
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit">Save</Button>
      </>}>
      <Field label="Name" hint="Short id: lowercase letters, digits and dashes">
        <Input value={form.name} onChange={set('name')} disabled={!isNew} placeholder="code-review" />
      </Field>
      <Field label="When to use it" hint="One line. The worker reads this to decide whether a task fits the skill.">
        <Input value={form.description} onChange={set('description')}
          placeholder="How to review a change. Use before reporting work as done." />
      </Field>
      <Field label="Instructions" hint="Markdown. Every worker with this skill is sent all of it, so keep it to what is needed.">
        <Textarea value={form.body} onChange={set('body')} className="max-h-[28rem] min-h-56 font-mono text-[13px]! leading-normal" />
      </Field>
      {error && <Notice tone="error">{error}</Notice>}
    </Modal>
  );
}

// ---------- import the skills that are on this computer ----------

function ImportDialog({ names, onClose, onDone }) {
  const [folder, setFolder] = useState('');
  const [found, setFound] = useState(null); // null while looking
  const [picked, setPicked] = useState([]); // their folders
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const look = async () => {
    setFound(null); setError(null);
    try {
      const list = await api('GET', '/skills/found?folder=' + encodeURIComponent(folder));
      setFound(list);
      setPicked([]); // you choose: each skill you import is text that its workers are sent
    } catch (err) { setFound([]); setError(err.message); }
  };
  useEffect(() => { look(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = where => setPicked(picked.includes(where) ? picked.filter(p => p !== where) : [...picked, where]);

  const add = async () => {
    setBusy(true); setError(null);
    const failed = [];
    let count = 0;
    for (const k of found.filter(k => picked.includes(k.folder))) {
      try {
        await api('PUT', '/skills/' + encodeURIComponent(k.name), { description: k.description, body: k.body });
        count += 1;
      } catch (err) { failed.push(k.name + ': ' + err.message); }
    }
    setBusy(false);
    if (failed.length) { setError(failed.join(' ')); if (count) await onDone(count, true); }
    else await onDone(count, false);
  };

  return (
    <Modal onClose={onClose} title="Import skills from this computer"
      about="The skills of Claude Code are listed by themselves. To look somewhere else too, give a folder that holds a SKILL.md, or folders that do."
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button disabled={busy || !picked.length} onClick={add}>
          {picked.length ? `Import ${picked.length}` : 'Import'}
        </Button>
      </>}>
      <div className="flex items-end gap-2">
        <Field label="Another folder (optional)" className="flex-1">
          <Input value={folder} onChange={e => setFolder(e.target.value)} placeholder="D:\code\my-app\.claude\skills"
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); look(); } }} />
        </Field>
        <Button variant="outline" onClick={look}>Look</Button>
      </div>
      {found === null && <p className="text-muted-foreground">Looking…</p>}
      {found?.length === 0 && !error && (
        <p className="text-muted-foreground">
          No skills found. When the platform runs in containers it cannot see your folders: upload the
          SKILL.md file instead.
        </p>
      )}
      {found?.length > 0 && (
        // "relative" keeps the tick boxes' hidden inputs inside this list, so only the list scrolls.
        <div className="relative max-h-96 overflow-auto">
          {found.map(k => (
            <label key={k.folder} className={cn(ROW, 'gap-3', k.problem ? 'opacity-60' : 'cursor-pointer')}>
              <Checkbox className="mt-0.5" checked={picked.includes(k.folder)} disabled={!!k.problem}
                onCheckedChange={() => toggle(k.folder)} />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{k.name || '(no name)'}</span>
                <span className="line-clamp-2 text-muted-foreground">{k.description || 'No description'}</span>
                <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{k.folder}</span>
                {[k.problem && 'Cannot be imported: ' + k.problem + '.',
                  !k.problem && names.includes(k.name) && 'Replaces the skill you already have with this name.',
                  k.other_files > 0 && `Its ${k.other_files >= 99 ? '99+' : k.other_files} other file${k.other_files === 1 ? ' is' : 's are'} not imported: workers get the instructions only.`,
                ].filter(Boolean).map(note => (
                  <span key={note} className="block text-xs text-warning">{note}</span>
                ))}
              </span>
            </label>
          ))}
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </Modal>
  );
}

// ---------- the tab ----------

function SkillCard({ skill, onEdit, onDelete }) {
  return (
    <Card>
      <CardContent className="grid gap-2">
        <div>
          <h3 className="text-base font-medium">{skill.name}</h3>
          <p>{skill.description || 'No description'}</p>
        </div>
        <p className="line-clamp-3 whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{skill.body}</p>
        <p className="text-muted-foreground">
          {skill.used_by.length ? 'Used by ' + skill.used_by.join(', ')
            : 'No worker has it yet. Give it to a worker on the Team tab, under More settings.'}
        </p>
        <div className="mt-1 flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={onEdit}>Edit</Button>
          <Button size="sm" variant="destructive" onClick={onDelete}>Delete</Button>
        </div>
      </CardContent>
    </Card>
  );
}

export default function SkillsTab({ skills, reload, notify, fail }) {
  const [editing, setEditing] = useState(null); // {skill, isNew}
  const [importing, setImporting] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const file = useRef(null);
  const names = skills.map(k => k.name);

  // A SKILL.md from anywhere: read it, then let the user check it before it is saved.
  const upload = async event => {
    const picked = event.target.files[0];
    event.target.value = ''; // so that the same file can be picked again
    if (!picked) return;
    try {
      const fallback = /^skill\.md$/i.test(picked.name) ? '' : picked.name.replace(/\.[^.]*$/, '');
      const skill = await api('POST', '/skills/read', { text: await picked.text(), name: fallback });
      setEditing({ skill, isNew: true });
    } catch (err) { fail(err); }
  };

  const remove = async () => {
    setDeleting(null);
    try {
      await api('DELETE', '/skills/' + encodeURIComponent(deleting.name));
      await reload();
      notify('Skill ' + deleting.name + ' deleted');
    } catch (err) { fail(err); }
  };

  return (
    <div className="grid gap-6">
      <PageTitle title="Skills"
        about="Instructions for particular kinds of work, such as how to review code. They are shared by all projects, and a worker follows the ones you give it.">
        <MenuButton label="Add skill" icon={PlusIcon} items={[
          ['Import from this computer', FolderOpenIcon, () => setImporting(true)],
          ['Upload a SKILL.md file', FileUpIcon, () => file.current.click()],
          ['Write a new one', PencilIcon, () => setEditing({ skill: BLANK, isNew: true })],
        ]} />
        <input ref={file} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" hidden onChange={upload} />
      </PageTitle>
      {!skills.length && <Notice>No skills yet. Import the ones you already use with Claude Code, or write one.</Notice>}
      <div className="grid items-start gap-4 md:grid-cols-2">
        {skills.map(k => (
          <SkillCard key={k.name} skill={k} onEdit={() => setEditing({ skill: k, isNew: false })}
            onDelete={() => setDeleting(k)} />
        ))}
      </div>
      {editing && (
        <SkillDialog skill={editing.skill} isNew={editing.isNew} names={names} onClose={() => setEditing(null)}
          onSaved={async name => { setEditing(null); await reload(); notify('Skill ' + name + ' saved'); }} />
      )}
      {importing && (
        <ImportDialog names={names} onClose={() => setImporting(false)}
          onDone={async (count, stay) => {
            await reload();
            if (!stay) setImporting(false);
            notify(`${count} skill${count === 1 ? '' : 's'} imported. Give them to workers on the Team tab.`);
          }} />
      )}
      <Confirm open={!!deleting} title={`Delete ${deleting?.name}?`} action="Delete skill"
        onConfirm={remove} onClose={() => setDeleting(null)}>
        The skill is deleted for good. Files it was imported from are not touched.
      </Confirm>
    </div>
  );
}
