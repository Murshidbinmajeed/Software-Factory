import React, { useState } from 'react';
import { LinkIcon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

import { api } from './api.js';
import { Field, Hint, Modal, Notice, Pick, ROW } from './parts.jsx';

function LinkDialog({ project, link, free, onClose, onDone }) {
  const isNew = !link.project;
  const [form, setForm] = useState({ ...link, project: link.project || free[0] || '' });
  const [error, setError] = useState('');
  const url = `/projects/${project.name}/links/${form.project}`;
  const act = async (method, body, text) => {
    try { await api(method, url, body); await onDone(text); } catch (err) { setError(err.message); }
  };
  const save = () => act('PUT', { description: form.description, approval: form.approval }, 'Link saved');
  return (
    <Modal onClose={onClose} onSubmit={save}
      title={isNew ? `Let ${project.name} ask another project` : `${project.name} may ask ${form.project}`}
      footer={<>
        {!isNew && (
          <Button variant="destructive" className="sm:mr-auto" onClick={() => act('DELETE', undefined, 'Link removed')}>
            Remove link
          </Button>
        )}
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={!form.project}>Save</Button>
      </>}>
      {isNew && (
        <Field label="Project">
          <Pick value={form.project} onChange={value => setForm({ ...form, project: value })} options={free.map(p => [p, p])} />
        </Field>
      )}
      <Field label="What it is, and what to ask it for" hint="The head and the team leads read this to decide when to ask.">
        <Input value={form.description} onChange={e => setForm({ ...form, description: e.target.value })}
          placeholder="The payments service: its API and refunds" />
      </Field>
      <div className="flex items-start gap-3">
        <Switch id="link-approval" className="mt-0.5" checked={form.approval}
          onCheckedChange={approval => setForm({ ...form, approval })} />
        <div className="grid gap-1">
          <Label htmlFor="link-approval">Ask me before work is requested</Label>
          <Hint>
            Work costs money and changes files in {form.project || 'the other project'}. Questions only
            read there, and are always sent without asking you.
          </Hint>
        </div>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
    </Modal>
  );
}

export default function Links({ project, projects, reload, notify }) {
  const [editing, setEditing] = useState(null);
  const free = projects.filter(p => p !== project.name && !project.links.some(l => l.project === p));
  const about = (project.asked_by.length ? `Can be asked by: ${project.asked_by.join(', ')}. ` : '')
    + (project.links.length ? '' : 'A linked project can be asked questions, and asked to do work, by the head and team leads of this one.');
  return (
    <Card>
      <CardContent className="grid gap-3">
        <h2 className="text-base font-medium">Linked projects</h2>
        {project.links.length > 0 && (
          <div>
            {project.links.map(l => (
              <button type="button" key={l.project} onClick={() => setEditing(l)} className={cn(ROW, 'items-center')}>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">May ask {l.project}</span>
                  <span className="block text-muted-foreground">{l.description || 'No description'}</span>
                </span>
                <Badge variant="outline" className={l.approval ? 'border-warning/50 text-warning' : 'text-muted-foreground'}>
                  {l.approval ? 'work needs approval' : 'work is sent directly'}
                </Badge>
              </button>
            ))}
          </div>
        )}
        {about && <p className="text-muted-foreground">{about}</p>}
        <div>
          <Button variant="outline" disabled={!free.length}
            onClick={() => setEditing({ project: '', description: '', approval: true })}>
            <LinkIcon data-icon="inline-start" />
            {free.length || project.links.length ? 'Link a project' : 'Link a project (there is no other yet)'}
          </Button>
        </div>
      </CardContent>
      {editing && (
        <LinkDialog project={project} link={editing} free={free} onClose={() => setEditing(null)}
          onDone={async text => { await reload(); setEditing(null); notify(text); }} />
      )}
    </Card>
  );
}
