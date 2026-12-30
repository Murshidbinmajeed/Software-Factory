import React, { useId, useState } from 'react';
import { ChevronDownIcon } from 'lucide-react';

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

import { backendLabel } from './api.js';
import { Field, GroupTitle, Hint, ModelPick, Pick, Tick } from './parts.jsx';

export const TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash', 'WebSearch', 'WebFetch'];
const NEED_RULES = ['Bash', 'WebSearch', 'WebFetch']; // refused unless listed in "Allowed commands"

export const BLANK = { name: '', title: '', description: '', reports_to: '', model: '', backend: '',
                       tools: '', allow: [], mcp: [], skills: [], approval: false, folder: '', role: '' };

// A worker as the form holds it: empty text instead of nothing, "allow" as one line.
export const toForm = a => ({
  ...BLANK, ...a, reports_to: a.reports_to || '', model: a.model || '', backend: a.backend || '',
  skills: a.skills || [], mcp: a.mcp || [], allow: Array.isArray(a.allow) ? a.allow.join(', ') : a.allow || '',
});

// What a worker is and may do: everything but its name, title and manager.
// Used for a worker of a project (Team tab) and for one in the library.
// `settings` are those of the project, when there is one: its program and model are the defaults.
export default function WorkerFields({ form, setForm, backends, servers, skills, settings, formKey }) {
  const [more, setMore] = useState(false); // "More settings" is open
  const approvalId = useId();
  const set = key => e => setForm({ ...form, [key]: e.target.value });
  const put = key => value => setForm({ ...form, [key]: value });

  const tools = new Set(form.tools ? form.tools.split(',') : []);
  const toggleTool = tool => {
    tools.has(tool) ? tools.delete(tool) : tools.add(tool);
    setForm({ ...form, tools: TOOLS.filter(t => tools.has(t)).join(',') });
  };
  // The ones there are, plus any this worker names that no longer exist, so they can be unticked.
  const mcpNames = [...new Set([...servers.map(m => m.name), ...form.mcp])];
  const toggleMcp = name => setForm({ ...form, mcp:
    form.mcp.includes(name) ? form.mcp.filter(m => m !== name) : [...form.mcp, name] });
  const skillNames = [...new Set([...skills.map(k => k.name), ...form.skills])];
  const toggleSkill = name => setForm({ ...form, skills:
    form.skills.includes(name) ? form.skills.filter(k => k !== name) : [...form.skills, name] });

  const usual = settings?.backend || ''; // the program a worker runs on when it does not choose
  const usualBackend = backends.find(b => b.name === usual);
  const backend = backends.find(b => b.name === (form.backend || usual));
  const defaultModel = settings?.model && backend?.name === usual
    ? `Project default (${settings.model})` : 'Default of the program';

  // What the folded part holds, so that nothing set there is out of sight.
  const extras = [
    form.folder && form.folder + '/',
    form.skills.length > 0 && `${form.skills.length} skill${form.skills.length === 1 ? '' : 's'}`,
    form.mcp.length > 0 && `${form.mcp.length} MCP server${form.mcp.length === 1 ? '' : 's'}`,
  ].filter(Boolean).join(' · ');

  return (
    <>
      <Field label="What it does" hint="One line. Its manager reads this to decide who gets a task.">
        <Input value={form.description} onChange={set('description')} />
      </Field>
      <Field label="Role" hint="Plain English: how this worker should think and work, and what it must not do.">
        <Textarea value={form.role} onChange={set('role')} className="max-h-[28rem] min-h-36" />
      </Field>

      <div className="grid gap-2">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Runs on">
            <Pick value={form.backend} options={[
              ['', settings ? 'Project default' + (usualBackend ? ` (${usualBackend.label})` : '') : 'Default of the project it joins'],
              ...backends.map(b => [b.name, backendLabel(b)]),
            ]} onChange={next => {
              // A model name belongs to one program: another program starts at its default.
              const same = (next || usual) === (form.backend || usual);
              setForm({ ...form, backend: next, model: same ? form.model : '' });
            }} />
          </Field>
          <Field label="Model">
            <ModelPick key={formKey + '/' + (backend?.name || '')} value={form.model} onChange={put('model')}
              options={backend?.models || []} defaultText={defaultModel} />
          </Field>
        </div>
        {backend && <Hint>{backend.label}: {backend.note}</Hint>}
      </div>

      <div className="grid gap-2">
        <div>
          <GroupTitle>Tools</GroupTitle>
          <Hint>What it can do in the workspace. None means it can only think and delegate.</Hint>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {TOOLS.map(tool => (
            <Tick key={tool} label={tool} checked={tools.has(tool)} onChange={() => toggleTool(tool)} />
          ))}
        </div>
      </div>
      {(NEED_RULES.some(t => tools.has(t)) || form.allow) && (
        <Field label="Allowed commands"
          hint="Needed for Bash, WebSearch and WebFetch: what is not listed is refused. Comma-separated, such as Bash(python *), WebSearch, WebFetch.">
          <Input value={form.allow} onChange={set('allow')} placeholder="Bash(python *), Bash(node *)" />
        </Field>
      )}

      <div className="flex items-start gap-3">
        <Switch id={approvalId} className="mt-0.5" checked={!!form.approval} onCheckedChange={put('approval')} />
        <div className="grid gap-1">
          <Label htmlFor={approvalId}>Needs my approval</Label>
          <Hint>Each result this worker reports is held until you approve it or send it back with comments.</Hint>
        </div>
      </div>

      <Collapsible open={more} onOpenChange={setMore} className="rounded-lg border">
        <CollapsibleTrigger className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left outline-none hover:bg-accent/60 focus-visible:ring-3 focus-visible:ring-ring/50">
          <span className="shrink-0 font-medium">More settings</span>
          <span className="min-w-0 flex-1 truncate text-muted-foreground">{extras || 'Skills, MCP servers, team folder'}</span>
          <ChevronDownIcon className={cn('size-4 shrink-0 text-muted-foreground transition-transform', more && 'rotate-180')} />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="grid gap-5 border-t p-3">
            <div className="grid gap-2">
              <div>
                <GroupTitle>Skills</GroupTitle>
                <Hint>
                  {skillNames.length ? 'Instructions for particular kinds of work. The worker follows the ones you tick.'
                    : 'Instructions for particular kinds of work, such as how to review code. Import or write them on the Skills tab first.'}
                </Hint>
              </div>
              {skillNames.length > 0 && (
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  {skillNames.map(name => (
                    <Tick key={name} checked={form.skills.includes(name)} onChange={() => toggleSkill(name)}
                      label={skills.some(k => k.name === name) ? name : name + ' (does not exist)'} />
                  ))}
                </div>
              )}
            </div>
            <Field label="Team folder"
              hint="For a team lead: it and everyone below it create and change files only in this folder of the workspace, and in docs/. Empty = same as its manager. Enforced for the file tools of Claude Code; for commands and other programs it is an instruction.">
              <Input value={form.folder} onChange={set('folder')} placeholder="backend" />
            </Field>
            <div className="grid gap-2">
              <div>
                <GroupTitle>MCP servers</GroupTitle>
                <Hint>
                  {mcpNames.length ? 'Outside tools. The worker may use every tool of the ones you tick, without asking.'
                    : 'Outside tools, such as a browser or GitHub. Add them on the MCP servers tab first.'}
                </Hint>
              </div>
              {mcpNames.length > 0 && (
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  {mcpNames.map(name => (
                    <Tick key={name} checked={form.mcp.includes(name)} onChange={() => toggleMcp(name)}
                      label={servers.some(m => m.name === name) ? name : name + ' (does not exist)'} />
                  ))}
                </div>
              )}
            </div>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </>
  );
}
