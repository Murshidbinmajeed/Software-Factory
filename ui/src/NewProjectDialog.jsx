import React, { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { api } from './api.js';
import { Field, Modal, Notice, Pick } from './parts.jsx';

const MINE = 'mine:';

export default function NewProjectDialog({ open, onClose, onCreated }) {
  const [templates, setTemplates] = useState([]);
  const [teams, setTeams] = useState([]); // the teams you keep in the library
  const [name, setName] = useState('');
  const [template, setTemplate] = useState('');
  const [workspace, setWorkspace] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setName(''); setWorkspace(''); setError('');
    api('GET', '/templates').then(list => {
      setTemplates(list);
      setTemplate(list.some(t => t.name === 'software-team') ? 'software-team' : '');
    }).catch(err => setError(err.message));
    api('GET', '/teams').then(list => setTeams(list.filter(t => t.source === 'library'))).catch(() => {});
  }, [open]);

  // The choice is a ready-made project team, or "mine:" and one of your library teams.
  const own = template.startsWith(MINE) ? teams.find(t => t.name === template.slice(MINE.length)) : null;
  const about = own ? own.about || `Your team: ${own.agents.map(a => a.title).join(', ')}.`
    : templates.find(t => t.name === template)?.about
      || 'No workers. Add workers and teams from the library afterwards, on the Team tab.';

  const create = async () => {
    const project = name.trim();
    try {
      await api('POST', '/projects', { name: project, template: own ? '' : template, workspace: workspace.trim() });
    } catch (err) { return setError(err.message); }
    try {
      if (own) await api('POST', `/projects/${project}/teams`, { team: own.name, source: 'library' });
    } catch (err) { setError('The project was created, but its team was not added: ' + err.message); }
    onCreated(project);
  };

  return (
    <Modal open={open} onClose={onClose} onSubmit={create} title="New project"
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit">Create</Button>
      </>}>
      <Field label="Name" hint="Lowercase letters, digits, - and _. Used as the folder name.">
        <Input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="my-app" />
      </Field>
      <Field label="Team" hint={about}>
        <Pick value={template} onChange={setTemplate}
          options={[...templates.map(t => [t.name, t.name]),
                    ...teams.map(t => [MINE + t.name, t.name + ' (your team)']), ['', 'No team yet']]} />
      </Field>
      <Field label="Existing folder (optional)"
        hint="Full path of a codebase the team should work in. Leave empty to start with a new, empty workspace.">
        <Input value={workspace} onChange={e => setWorkspace(e.target.value)} placeholder="D:\code\my-app" />
      </Field>
      {error && <Notice tone="error">{error}</Notice>}
    </Modal>
  );
}
