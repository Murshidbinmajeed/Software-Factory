import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckIcon, ChevronDownIcon, PlayIcon, RotateCcwIcon, SquareIcon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

import { api, duration, isLive, money } from './api.js';
import Markdown from './Markdown.jsx';
import { Field, Notice, ROW, StatusBadge, TaskProgress } from './parts.jsx';

// Rebuild the task list from the event log: each event moves one task to a new state.
function tasksOf(events) {
  const tasks = new Map();
  for (const ev of events) {
    if (ev.task == null) continue;
    if (ev.kind === 'task')
      tasks.set(ev.task, { id: ev.task, from: ev.from, to: ev.to, text: ev.text,
                           state: 'todo', result: '', notes: [] });
    const t = tasks.get(ev.task);
    if (!t) continue;
    if (ev.kind === 'start') t.state = 'doing';
    if (ev.kind === 'review') { t.state = 'review'; t.result = ev.text; }
    if (ev.kind === 'changes') { t.state = 'doing'; t.notes.push(ev.text); }
    if (ev.kind === 'result') { t.state = 'done'; t.result = ev.text; }
  }
  return [...tasks.values()];
}

// A small heading above a part of a card.
function Caption({ className, children }) {
  return <p className={cn('text-xs font-medium text-muted-foreground', className)}>{children}</p>;
}

// ---------- approval gate ----------

function Gate({ project, runId, pending, fail }) {
  const [comments, setComments] = useState('');
  const [sending, setSending] = useState(false);
  const send = async approved => {
    setSending(true);
    try {
      await api('POST', `/projects/${project}/runs/${runId}/approvals/${pending.id}`,
        { approved, comments });
    } catch (err) { fail(err); setSending(false); }
  };
  return (
    <div className="grid gap-3 rounded-lg border border-warning/50 bg-warning/10 p-3">
      <p className="text-base font-semibold">
        {pending.to_project ? `${pending.agent} wants to ask the project ${pending.to_project} to do this` : `${pending.agent} needs your approval`}
      </p>
      <div className="max-h-80 overflow-auto rounded-md border bg-card p-3">
        <Markdown>{pending.text}</Markdown>
      </div>
      <Textarea value={comments} onChange={e => setComments(e.target.value)} className="max-h-60 bg-card dark:bg-card"
        aria-label="Comments"
        placeholder={pending.to_project ? 'Why not, or what instead? (only needed to refuse)' : 'What should change? (only needed to request changes)'} />
      <div className="flex flex-wrap gap-2">
        <Button disabled={sending} onClick={() => send(true)}>
          <CheckIcon data-icon="inline-start" />{pending.to_project ? 'Send request' : 'Approve'}
        </Button>
        <Button variant="outline" disabled={sending || !comments.trim()} onClick={() => send(false)}>
          <RotateCcwIcon data-icon="inline-start" />{pending.to_project ? 'Do not send' : 'Request changes'}
        </Button>
      </div>
    </div>
  );
}

// ---------- board ----------

const COLUMNS = [
  ['todo', 'To do', 'bg-muted-foreground'],
  ['doing', 'In progress', 'bg-info'],
  ['review', 'Your review', 'bg-warning'],
  ['done', 'Done', 'bg-success'],
];

function TaskCard({ task }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-lg border bg-card">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="block w-full rounded-lg p-2.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{task.to}</span>
            <span className="block truncate text-xs text-muted-foreground">#{task.id} from {task.from}</span>
          </span>
          <ChevronDownIcon className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
        </span>
        {!open && (
          <span className="mt-1 line-clamp-3 text-muted-foreground [overflow-wrap:anywhere]">{task.text}</span>
        )}
      </button>
      {open && (
        <div className="grid gap-2 px-2.5 pb-2.5">
          <div>
            <Caption>Task</Caption>
            <Markdown>{task.text}</Markdown>
          </div>
          {task.notes.map((note, i) => (
            <div key={i}>
              <Caption className="text-warning">Changes you asked for</Caption>
              <Markdown>{note}</Markdown>
            </div>
          ))}
          {task.result && (
            <div>
              <Caption>Result</Caption>
              <Markdown>{task.result}</Markdown>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Board({ run, tasks }) {
  if (!tasks.length)
    return (
      <p className="text-muted-foreground">
        {run.events.length ? 'This run was made before the task board existed. See Activity.' : 'No tasks yet.'}
      </p>
    );
  return (
    <div className="grid items-start gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr))]">
      {COLUMNS.map(([key, title, dot]) => {
        const mine = tasks.filter(t => t.state === key);
        // "To do" and "Your review" are mostly empty: shown only when they hold something.
        if (!mine.length && key !== 'doing' && key !== 'done') return null;
        return (
          <div key={key} className="grid min-h-24 content-start gap-2 rounded-lg bg-muted/60 p-2">
            <div className="flex items-center gap-2 px-1">
              <span className={cn('size-2 rounded-full', dot)} />
              <h3 className="font-medium">{title}</h3>
              <Badge variant="secondary" className="px-1.5 tabular-nums">{mine.length}</Badge>
            </div>
            {mine.map(t => <TaskCard key={t.id} task={t} />)}
          </div>
        );
      })}
    </div>
  );
}

// ---------- activity ----------

const KIND = {
  task: ['gives a task', 'border-border'],
  result: ['reports back', 'border-success'],
  review: ['is waiting for your approval', 'border-warning'],
  approved: ['was approved by you', 'border-success'],
  changes: ['was sent back with changes', 'border-warning'],
  tool: ['uses a tool', 'border-info'],
  blocked: ['was blocked by the platform', 'border-destructive'],
};

function ActivityItem({ event, task }) {
  const [open, setOpen] = useState(false);
  const [label, line] = KIND[event.kind] || [event.kind, 'border-border'];
  const who = event.from ? `${event.from} → ${event.to}` : task ? task.to : '';
  return (
    <div className={cn('border-l-[3px] py-1 pl-3', line)}>
      <span className="font-medium">{who}</span>
      <span className="ml-2 text-xs text-muted-foreground">{label}</span>
      {event.text && (
        <Markdown onClick={() => setOpen(!open)} title="Click to expand or collapse"
          className={cn('mt-1 cursor-pointer',
            !open && 'max-h-[6.2em] overflow-hidden [mask-image:linear-gradient(#000_60%,transparent)]')}>
          {event.text}
        </Markdown>
      )}
    </div>
  );
}

function Activity({ run, tasks }) {
  const byId = useMemo(() => new Map(tasks.map(t => [t.id, t])), [tasks]);
  return (
    <div className="grid gap-3">
      {run.events.filter(ev => ev.kind !== 'start').map(ev => (
        <ActivityItem key={ev.id} event={ev} task={byId.get(ev.task)} />
      ))}
    </div>
  );
}

// ---------- costs ----------

function Costs({ run }) {
  const total = run.costs.reduce(
    (a, c) => ({ calls: a.calls + c.calls, cost: a.cost + c.cost, seconds: a.seconds + c.seconds }),
    { calls: 0, cost: 0, seconds: 0 });
  return (
    <>
      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Worker</TableHead>
              <TableHead>Runs on</TableHead>
              <TableHead className="text-right">Calls</TableHead>
              <TableHead className="text-right">Working time</TableHead>
              <TableHead className="text-right">Cost</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {run.costs.map(c => (
              <TableRow key={c.agent + '/' + c.backend}>
                <TableCell>{c.agent}</TableCell>
                <TableCell>{c.backend}</TableCell>
                <TableCell className="text-right tabular-nums">{c.calls}</TableCell>
                <TableCell className="text-right tabular-nums">{duration(c.seconds)}</TableCell>
                <TableCell className="text-right tabular-nums">{money(c.cost)}</TableCell>
              </TableRow>
            ))}
            {!run.costs.length && (
              <TableRow><TableCell colSpan={5}>No calls recorded for this run.</TableCell></TableRow>
            )}
          </TableBody>
          <TableFooter>
            <TableRow className="font-semibold">
              <TableCell>Total</TableCell>
              <TableCell />
              <TableCell className="text-right tabular-nums">{total.calls}</TableCell>
              <TableCell className="text-right tabular-nums">{duration(total.seconds)}</TableCell>
              <TableCell className="text-right tabular-nums">{money(total.cost)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </div>
      <p className="mt-3 text-muted-foreground">
        Run time: {duration(run.elapsed)}, not counting time it was stopped or queued. Working time adds up every worker's own
        time, so it is larger than the run time when workers work in parallel. Cost is what the agent
        program reports for each call. Claude Code reports API prices, which on a subscription plan is
        an estimate and not a bill; Codex reports no cost, so its calls show $0.00 and do not count
        toward the budget.
      </p>
    </>
  );
}

// ---------- one run ----------

// What this run asked of other projects.
function Requests({ requests, onOpen }) {
  return (
    <div className="grid gap-1.5">
      <Caption>Asked of other projects</Caption>
      {requests.map(r => (
        <div key={r.run} className="flex flex-wrap items-center gap-2 rounded-lg border py-1.5 pr-1.5 pl-3">
          <p className="flex-1">
            #{r.task} {r.kind === 'question' ? 'Question to' : 'Work for'} <strong>{r.project}</strong> · {money(r.cost)}
          </p>
          <StatusBadge status={r.status} />
          <Button variant="ghost" size="sm" onClick={() => onOpen(r.project, r.run)}>Open</Button>
        </div>
      ))}
    </div>
  );
}

const RESULT_BOX = {
  done: 'border-success/40 bg-success/10',
  failed: 'border-destructive/50 bg-destructive/10',
};

function RunDetail({ project, run, onOpen, fail }) {
  const [pane, setPane] = useState('board');
  const tasks = useMemo(() => tasksOf(run.events), [run.events]);
  const live = isLive(run.status);
  const count = state => tasks.filter(t => t.state === state).length;
  // "2 in progress · 1 waiting for your review · 3 to do", leaving out what is zero.
  const rest = [[count('doing'), 'in progress'], [count('review'), 'waiting for your review'], [count('todo'), 'to do']]
    .filter(([n]) => n > 0).map(([n, text]) => `${n} ${text}`).join(' · ');
  const [sending, setSending] = useState(false);
  const act = async what => {
    setSending(true);
    try { await api('POST', `/projects/${project}/runs/${run.id}/${what}`); } catch (err) { fail(err); }
    setSending(false);
  };
  return (
    <Card className="relative">
      {live && run.status !== 'queued' && (
        // Moving while the team works; still and amber while the run waits for you.
        <div role="progressbar" aria-label={run.status}
          className={cn('absolute inset-x-0 top-0 h-0.5 overflow-hidden', run.status === 'running' ? 'bg-primary/20' : 'bg-warning')}>
          {run.status === 'running' && <div className="h-full w-1/4 animate-[run-working_1.4s_ease-in-out_infinite] bg-primary" />}
        </div>
      )}
      <CardContent className="grid gap-4">
        <div className="grid gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-medium">Run #{run.id}</h2>
            <StatusBadge status={run.stopping ? 'stopping' : run.status} />
            <span className="flex-1" />
            {run.can_resume && (
              <Button size="sm" disabled={sending} onClick={() => act('resume')}>
                <PlayIcon data-icon="inline-start" />Resume
              </Button>
            )}
            {(live || run.status === 'interrupted') && (
              <Button size="sm" variant="destructive" disabled={sending || run.stopping} onClick={() => act('stop')}>
                <SquareIcon data-icon="inline-start" />{run.status === 'queued' ? 'Remove from queue' : 'Stop'}
              </Button>
            )}
          </div>
          {run.sender && (
            <div className="flex items-center gap-2">
              <p className="text-muted-foreground">
                {run.kind === 'question' ? 'Question' : 'Work requested'} by {run.sender}
              </p>
              {run.asked_by && (
                <Button variant="ghost" size="sm" onClick={() => onOpen(run.asked_by.project, run.asked_by.run)}>Open that run</Button>
              )}
            </div>
          )}
          <p className={cn('text-base font-medium [overflow-wrap:anywhere]', run.sender && 'whitespace-pre-wrap')}>{run.goal}</p>
        </div>

        <TaskProgress done={count('done')} total={tasks.length} status={run.status}>
          {rest && <span className="text-muted-foreground"> · {rest}</span>}
        </TaskProgress>

        {run.key_findings.length > 0 && !isLive(run.status) && (
          <Notice tone="error" title="Possible keys or passwords in files.">
            Check these before you share or publish the work. A real key that was in a file should be
            replaced with a new one.
            {run.key_findings.map(f => (
              <div key={f.file + f.line}>{f.file}{f.line ? ', line ' + f.line : ''}: {f.what}</div>
            ))}
          </Notice>
        )}
        {run.note && <Notice>{run.note}</Notice>}
        {run.status === 'interrupted' && (
          <Notice tone="warning">
            The backend stopped while this run was working. Finished steps are saved: Resume continues
            after the last one. Later runs of this project wait until you resume or stop it.
          </Notice>
        )}

        {run.pending.map(p => (
          <Gate key={p.id} project={project} runId={run.id} pending={p} fail={fail} />
        ))}

        {run.requests.length > 0 && <Requests requests={run.requests} onOpen={onOpen} />}

        <Tabs value={pane} onValueChange={setPane} className="gap-4">
          <div className="border-b pb-1">
            <TabsList variant="line">
              <TabsTrigger value="board" className="px-3">Board ({tasks.length})</TabsTrigger>
              <TabsTrigger value="activity" className="px-3">Activity</TabsTrigger>
              <TabsTrigger value="costs" className="px-3">Costs</TabsTrigger>
            </TabsList>
          </div>
          {/* Panes stay mounted so opened cards stay open when you switch back. */}
          <TabsContent value="board" forceMount className="data-[state=inactive]:hidden"><Board run={run} tasks={tasks} /></TabsContent>
          <TabsContent value="activity" forceMount className="data-[state=inactive]:hidden"><Activity run={run} tasks={tasks} /></TabsContent>
          <TabsContent value="costs" forceMount className="data-[state=inactive]:hidden"><Costs run={run} /></TabsContent>
        </Tabs>

        {!live && run.status !== 'interrupted' && (
          <div className="grid gap-2 border-t pt-4">
            <h3 className="font-medium">{run.status === 'done' ? 'Final result' : 'Run ' + run.status}</h3>
            <div className={cn('rounded-lg border p-3', RESULT_BOX[run.status] || 'border-info/40 bg-info/10')}>
              <Markdown>{run.result ?? run.error ?? 'You stopped this run. Resume continues after its last finished step.'}</Markdown>
            </div>
            <Caption className="mt-2">Files changed in this run</Caption>
            <div className="flex flex-wrap gap-1.5">
              {run.files.map(f => <Badge key={f} variant="outline" className="h-auto font-mono font-normal whitespace-normal [overflow-wrap:anywhere]">{f}</Badge>)}
              {!run.files.length && <span className="text-muted-foreground">None</span>}
            </div>
            <p className="mt-1 text-muted-foreground [overflow-wrap:anywhere]">
              Workspace: <code className="font-mono text-[13px]">{run.workspace}</code>
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ---------- the tab ----------

export default function RunsTab({ project, initialRun, onOpen, reload, fail }) {
  const name = project.name;
  const [runs, setRuns] = useState([]);
  const [runId, setRunId] = useState(initialRun);
  const [run, setRun] = useState(null);
  const [goal, setGoal] = useState('');

  // With no run open, the newest one is opened: that is the one you most likely came for.
  const loadRuns = useCallback(
    () => api('GET', `/projects/${name}/runs`).then(list => {
      setRuns(list);
      setRunId(open => open ?? list[0]?.id ?? null);
    }).catch(fail), [name, fail]);

  // Fetch the open run. An answer for a run that is no longer open is dropped.
  const openId = useRef(null);
  openId.current = runId;
  const loadRun = useCallback(async () => {
    const id = openId.current;
    if (!id) return;
    try {
      const data = await api('GET', `/projects/${name}/runs/${id}`);
      if (openId.current === id) setRun(data);
    } catch (err) { fail(err); }
  }, [name, fail]);
  useEffect(() => { setRun(null); loadRun(); }, [runId, loadRun]);

  // Live updates: the backend says which runs changed and we fetch them again.
  // "ready" comes at every (re)connection, to catch up on what was missed.
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const source = new EventSource(`/api/projects/${name}/stream`);
    const refresh = () => { loadRuns(); loadRun(); reload().catch(() => {}); };
    source.addEventListener('ready', () => { setOffline(false); refresh(); });
    source.addEventListener('runs', refresh);
    source.onerror = () => setOffline(true); // the browser keeps trying to reconnect
    return () => source.close();
  }, [name]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async () => {
    try {
      const { id } = await api('POST', `/projects/${name}/runs`, { goal });
      setGoal('');
      setRunId(id);
    } catch (err) { fail(err); }
  };

  return (
    <div className="grid items-start gap-6 md:grid-cols-[minmax(300px,360px)_minmax(0,1fr)]">
      <div className="grid gap-6">
        {offline && <Notice tone="error">No connection to the backend. Trying again…</Notice>}
        <Card>
          <CardContent className="grid gap-3">
            <h2 className="text-base font-medium">New run</h2>
            {project.problem && <Notice tone="warning">This project cannot run yet: {project.problem}</Notice>}
            <Field label="Goal" hint="Given to the head of the team. The team continues from what is already in the workspace.">
              <Textarea value={goal} onChange={e => setGoal(e.target.value)} className="max-h-72 min-h-20"
                placeholder="Build a command line tool that..." />
            </Field>
            <div>
              <Button disabled={!goal.trim() || !!project.problem} onClick={start}>
                <PlayIcon data-icon="inline-start" />
                {runs.some(r => isLive(r.status)) ? 'Add to queue' : 'Run'}
              </Button>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="grid gap-3">
            <h2 className="text-base font-medium">Past runs <span className="text-muted-foreground">({runs.length})</span></h2>
            {runs.length > 0
              ? (
                <div>
                  {runs.map(r => (
                    <button type="button" key={r.id} aria-current={r.id === runId} onClick={() => setRunId(r.id)} className={ROW}>
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 [overflow-wrap:anywhere]">{r.goal}</span>
                        <span className="block text-xs text-muted-foreground">
                          #{r.id} · {money(r.cost)}{r.sender ? ` · ${r.kind} from ${r.sender}` : ''}
                        </span>
                        <span className="mt-1 block"><TaskProgress small done={r.tasks_done} total={r.tasks} status={r.status} /></span>
                      </span>
                      <StatusBadge status={r.status} className="mt-0.5" />
                    </button>
                  ))}
                </div>
              )
              : <p className="text-muted-foreground">None yet.</p>}
          </CardContent>
        </Card>
      </div>

      {run && run.id === runId
        ? <RunDetail key={run.id} project={name} run={run} onOpen={onOpen} fail={fail} />
        : (
          <Card>
            <CardContent>
              <p className="text-muted-foreground">
                Write a goal and choose Run, or pick a past run to see what the team did.
              </p>
            </CardContent>
          </Card>
        )}
    </div>
  );
}
