import React, { useEffect, useState } from 'react';
import { DownloadIcon, SaveIcon, Trash2Icon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

import { api, backendLabel, money } from './api.js';
import Links from './Links.jsx';
import { Confirm, Field, Hint, ModelPick, Pick } from './parts.jsx';

function Settings({ project, backends, reload, notify, fail }) {
  const [form, setForm] = useState(project.settings);
  // Compare by content: the project is fetched again whenever a run changes, and
  // that must not wipe what is being typed here.
  const saved = JSON.stringify(project.settings);
  useEffect(() => setForm(JSON.parse(saved)), [project.name, saved]);
  const set = key => e => setForm({ ...form, [key]: e.target.value });
  const backend = backends.find(b => b.name === form.backend);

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
      <CardContent>
        <form className="grid gap-5" onSubmit={save} autoComplete="off">
          <h2 className="text-base font-medium">Project settings</h2>
          <Field label="Workspace folder"
            hint={'Where the team works; files stay between runs. Now using: ' + project.workspace}>
            <Input value={form.workspace} onChange={set('workspace')} placeholder="Empty = the project's own folder" />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Budget per run ($)" hint="0 = no limit">
              <Input type="number" min={0} step={0.5} value={form.budget_usd} onChange={set('budget_usd')} />
            </Field>
            <Field label="Call limit per run" hint="Calls to the agent program">
              <Input type="number" min={1} max={500} step={1} value={form.max_calls} onChange={set('max_calls')} />
            </Field>
          </div>
          <div className="grid gap-2">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Runs on" hint="For workers that do not choose">
                <Pick value={form.backend} onChange={value => setForm({ ...form, backend: value, model: value === form.backend ? form.model : '' })}
                  options={backends.map(b => [b.name, backendLabel(b)])} />
              </Field>
              <Field label="Default model" hint="For workers that do not choose">
                <ModelPick key={project.name + '/' + form.backend} value={form.model} options={backend?.models || []}
                  onChange={value => setForm({ ...form, model: value })} defaultText="Default of the program" />
              </Field>
            </div>
            {backend && <Hint>{backend.label}: {backend.note}</Hint>}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button type="submit"><SaveIcon data-icon="inline-start" />Save settings</Button>
            <p className="text-muted-foreground">Spent so far: {money(project.total_cost)}</p>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function ExportAndDelete({ project, onDeleted, fail }) {
  const [deleting, setDeleting] = useState(false);
  const remove = async () => {
    setDeleting(false);
    try {
      await api('DELETE', '/projects/' + project.name);
      onDeleted(project.name);
    } catch (err) { fail(err); }
  };
  return (
    <Card>
      <CardContent className="grid gap-3">
        <h2 className="text-base font-medium">Export and delete</h2>
        <p className="text-muted-foreground">
          Export writes the team as Markdown files, one per worker. Deleting removes the team and
          its run history; the files the team made are kept.
        </p>
        <div className="flex flex-wrap justify-between gap-2">
          <Button variant="outline" asChild>
            <a href={`/api/projects/${project.name}/export`}><DownloadIcon data-icon="inline-start" />Export team</a>
          </Button>
          <Button variant="destructive" onClick={() => setDeleting(true)}>
            <Trash2Icon data-icon="inline-start" />Delete project
          </Button>
        </div>
      </CardContent>
      <Confirm open={deleting} title={`Delete project ${project.name}?`} action="Delete project"
        onConfirm={remove} onClose={() => setDeleting(false)}>
        Its team and run history are deleted for good. The files the team made are kept,
        in {project.workspace}
      </Confirm>
    </Card>
  );
}

export default function SettingsTab({ project, projects, backends, reload, onDeleted, notify, fail }) {
  return (
    <div className="grid items-start gap-6 md:grid-cols-2">
      <Settings project={project} backends={backends} reload={reload} notify={notify} fail={fail} />
      <div className="grid gap-6">
        <Links project={project} projects={projects} reload={reload} notify={notify} />
        <ExportAndDelete project={project} onDeleted={onDeleted} fail={fail} />
      </div>
    </div>
  );
}
