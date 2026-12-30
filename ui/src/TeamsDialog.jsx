import React, { useEffect, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { api } from './api.js';
import { Field, Modal, Notice, Pick, ROW } from './parts.jsx';

// Adds a ready-made team, a lead with its people, to the project.
export function AddTeamDialog({ open, project, onClose, onAdded }) {
  const [teams, setTeams] = useState([]);
  const [picked, setPicked] = useState(0);
  const [under, setUnder] = useState('');
  const [error, setError] = useState('');
  const head = project.agents.find(a => !a.reports_to);
  const load = () => api('GET', '/teams').then(list => { setTeams(list); setPicked(0); })
    .catch(err => setError(err.message));
  useEffect(() => { if (open) { setError(''); setUnder(head?.name || ''); load(); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const team = teams[picked];

  const add = async () => {
    try {
      const { lead } = await api('POST', `/projects/${project.name}/teams`,
        { team: team.name, source: team.source, under });
      onAdded(lead);
    } catch (err) { setError(err.message); }
  };

  return (
    <Modal open={open} onClose={onClose} title="Add a team from the library"
      about="The project gets its own copy of the team's workers. Make and change teams on the Library tab."
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button disabled={!team} onClick={add}>Add team</Button>
      </>}>
      <div className="max-h-96 overflow-auto">
        {teams.map((t, i) => (
          <button type="button" key={t.source + '/' + t.name} aria-current={i === picked}
            onClick={() => setPicked(i)} className={ROW}>
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{t.name}</span>
              <span className="block text-muted-foreground">
                {(t.about ? t.about + ' ' : '') + '(' + t.agents.map(a => a.title).join(', ') + ')'}
              </span>
            </span>
            {t.source === 'library' && <Badge>yours</Badge>}
          </button>
        ))}
      </div>
      {project.agents.length > 0 ? (
        <Field label="Its lead reports to">
          <Pick value={under} onChange={setUnder} options={project.agents.map(a => [a.name, `${a.name} (${a.title})`])} />
        </Field>
      ) : <Notice>This project has no workers yet, so the team's lead becomes its head.</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
    </Modal>
  );
}

// Saves a worker and everyone below it for use in other projects.
export function SaveTeamDialog({ lead, project, onClose, onSaved }) {
  const [name, setName] = useState('');
  const [about, setAbout] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (lead) { setName(lead.replace(/[_-]?lead$/, '') || lead); setAbout(''); setError(''); }
  }, [lead]);
  const save = async () => {
    try {
      await api('PUT', '/teams/' + encodeURIComponent(name.trim()), { project: project.name, lead, about });
      onSaved(name.trim());
    } catch (err) { setError(err.message); }
  };
  return (
    <Modal open={!!lead} onClose={onClose} onSubmit={save} size="sm"
      title={`Save ${lead} and everyone below it as a team`}
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit">Save team</Button>
      </>}>
      <Field label="Team name" hint="Any project can then add it. A saved team with this name is replaced.">
        <Input autoFocus value={name} onChange={e => setName(e.target.value)} />
      </Field>
      <Field label="What it is for">
        <Input value={about} onChange={e => setAbout(e.target.value)} />
      </Field>
      {error && <Notice tone="error">{error}</Notice>}
    </Modal>
  );
}
