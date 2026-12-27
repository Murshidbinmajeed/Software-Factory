import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import Collapse from '@mui/material/Collapse';
import LinearProgress from '@mui/material/LinearProgress';
import List from '@mui/material/List';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemText from '@mui/material/ListItemText';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Tab from '@mui/material/Tab';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableFooter from '@mui/material/TableFooter';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Tabs from '@mui/material/Tabs';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import CheckIcon from '@mui/icons-material/Check';
import ExpandIcon from '@mui/icons-material/ExpandMore';
import PlayIcon from '@mui/icons-material/PlayArrow';
import ReplayIcon from '@mui/icons-material/Replay';
import StopIcon from '@mui/icons-material/Stop';

import { api, duration, isLive, money, STATUS_COLOR } from './api.js';
import Markdown from './Markdown.jsx';

function SectionTitle({ children }) {
  return <Typography variant="overline" color="text.secondary" component="h2">{children}</Typography>;
}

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
    <Alert severity="warning" icon={false} sx={{ mb: 2, '& .MuiAlert-message': { width: '100%' } }}>
      <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
        {pending.to_project ? `${pending.agent} wants to ask the project ${pending.to_project} to do this` : `${pending.agent} needs your approval`}
      </Typography>
      <Paper variant="outlined" sx={{ p: 1.5, my: 1.5, maxHeight: 320, overflow: 'auto' }}>
        <Markdown>{pending.text}</Markdown>
      </Paper>
      <TextField multiline minRows={2} value={comments} onChange={e => setComments(e.target.value)}
        placeholder={pending.to_project ? 'Why not, or what instead? (only needed to refuse)' : 'What should change? (only needed to request changes)'}
        sx={{ bgcolor: 'background.paper', borderRadius: 1 }} />
      <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
        <Button variant="contained" color="success" startIcon={<CheckIcon />} disabled={sending}
          onClick={() => send(true)}>{pending.to_project ? 'Send request' : 'Approve'}</Button>
        <Button variant="outlined" color="inherit" startIcon={<ReplayIcon />}
          disabled={sending || !comments.trim()} onClick={() => send(false)}>{pending.to_project ? 'Do not send' : 'Request changes'}</Button>
      </Stack>
    </Alert>
  );
}

// ---------- board ----------

const COLUMNS = [
  ['todo', 'To do', 'text.secondary'],
  ['doing', 'In progress', 'info.main'],
  ['review', 'Your review', 'warning.main'],
  ['done', 'Done', 'success.main'],
];

function TaskCard({ task }) {
  const [open, setOpen] = useState(false);
  return (
    <Paper variant="outlined" sx={{ p: 1.25, mb: 1, cursor: 'pointer' }} onClick={() => setOpen(!open)}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
          <Typography variant="subtitle2" noWrap>{task.to}</Typography>
          <Typography variant="caption" color="text.secondary" noWrap component="div">
            #{task.id} from {task.from}
          </Typography>
        </Box>
        <ExpandIcon fontSize="small" sx={{ transform: open ? 'rotate(180deg)' : 'none', transition: '0.2s' }} />
      </Stack>
      {!open && (
        <Typography variant="body2" color="text.secondary"
          sx={{ mt: 0.5, overflowWrap: 'anywhere', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
          {task.text}
        </Typography>
      )}
      <Collapse in={open} unmountOnExit>
        <Typography variant="caption" color="text.secondary">Task</Typography>
        <Markdown>{task.text}</Markdown>
        {task.notes.map((note, i) => (
          <Box key={i} sx={{ mt: 1 }}>
            <Typography variant="caption" color="warning.main">Changes you asked for</Typography>
            <Markdown>{note}</Markdown>
          </Box>
        ))}
        {task.result && (
          <Box sx={{ mt: 1 }}>
            <Typography variant="caption" color="text.secondary">Result</Typography>
            <Markdown>{task.result}</Markdown>
          </Box>
        )}
      </Collapse>
    </Paper>
  );
}

function Board({ run, tasks }) {
  if (!tasks.length)
    return (
      <Typography color="text.secondary">
        {run.events.length ? 'This run was made before the task board existed. See Activity.' : 'No tasks yet.'}
      </Typography>
    );
  return (
    <Box sx={{ display: 'grid', gap: 1.5, alignItems: 'start',
               gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))', xl: 'repeat(4, minmax(0, 1fr))' } }}>
      {COLUMNS.map(([key, title, color]) => {
        const mine = tasks.filter(t => t.state === key);
        return (
          <Box key={key} sx={{ bgcolor: 'action.hover', borderRadius: 2, p: 1, minHeight: 96 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center', px: 0.5, pb: 1 }}>
              <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: color }} />
              <Typography variant="overline" sx={{ lineHeight: 1.4 }}>{title}</Typography>
              <Chip size="small" label={mine.length} />
            </Stack>
            {mine.map(t => <TaskCard key={t.id} task={t} />)}
          </Box>
        );
      })}
    </Box>
  );
}

// ---------- activity ----------

const KIND = {
  task: ['gives a task', 'divider'],
  result: ['reports back', 'success.main'],
  review: ['is waiting for your approval', 'warning.main'],
  approved: ['was approved by you', 'success.main'],
  changes: ['was sent back with changes', 'warning.main'],
  tool: ['uses a tool', 'info.main'],
  blocked: ['was blocked by the platform', 'error.main'],
};

function ActivityItem({ event, task }) {
  const [open, setOpen] = useState(false);
  const [label, color] = KIND[event.kind] || [event.kind, 'divider'];
  const who = event.from ? `${event.from} → ${event.to}` : task ? task.to : '';
  return (
    <Box sx={{ borderLeft: 3, borderColor: color, pl: 1.5, py: 0.5, my: 1.5 }}>
      <Typography variant="subtitle2" component="span">{who}</Typography>
      <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>{label}</Typography>
      {event.text && (
        <Markdown onClick={() => setOpen(!open)} title="Click to expand or collapse"
          sx={{ cursor: 'pointer', mt: 0.5, ...(open ? {} : {
            maxHeight: '6.2em', overflow: 'hidden',
            maskImage: 'linear-gradient(#000 60%, transparent)' }) }}>
          {event.text}
        </Markdown>
      )}
    </Box>
  );
}

function Activity({ run, tasks }) {
  const byId = useMemo(() => new Map(tasks.map(t => [t.id, t])), [tasks]);
  return (
    <Box>
      {run.events.filter(ev => ev.kind !== 'start').map(ev => (
        <ActivityItem key={ev.id} event={ev} task={byId.get(ev.task)} />
      ))}
    </Box>
  );
}

// ---------- costs ----------

function Costs({ run }) {
  const total = run.costs.reduce(
    (a, c) => ({ calls: a.calls + c.calls, cost: a.cost + c.cost, seconds: a.seconds + c.seconds }),
    { calls: 0, cost: 0, seconds: 0 });
  return (
    <>
      <TableContainer component={Paper} variant="outlined">
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Worker</TableCell>
              <TableCell>Runs on</TableCell>
              <TableCell align="right">Calls</TableCell>
              <TableCell align="right">Working time</TableCell>
              <TableCell align="right">Cost</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {run.costs.map(c => (
              <TableRow key={c.agent + '/' + c.backend} hover>
                <TableCell>{c.agent}</TableCell>
                <TableCell>{c.backend}</TableCell>
                <TableCell align="right">{c.calls}</TableCell>
                <TableCell align="right">{duration(c.seconds)}</TableCell>
                <TableCell align="right">{money(c.cost)}</TableCell>
              </TableRow>
            ))}
            {!run.costs.length && (
              <TableRow><TableCell colSpan={5}>No calls recorded for this run.</TableCell></TableRow>
            )}
          </TableBody>
          <TableFooter>
            <TableRow sx={{ '& td': { fontWeight: 700, fontSize: '0.875rem', color: 'text.primary', borderBottom: 0 } }}>
              <TableCell>Total</TableCell>
              <TableCell />
              <TableCell align="right">{total.calls}</TableCell>
              <TableCell align="right">{duration(total.seconds)}</TableCell>
              <TableCell align="right">{money(total.cost)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </TableContainer>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
        Run time: {duration(run.elapsed)}, not counting time it was stopped or queued. Working time adds up every worker's own
        time, so it is larger than the run time when workers work in parallel. Cost is what the agent
        program reports for each call. Claude Code reports API prices, which on a subscription plan is
        an estimate and not a bill; Codex reports no cost, so its calls show $0.00 and do not count
        toward the budget.
      </Typography>
    </>
  );
}

// ---------- one run ----------

// What this run asked of other projects.
function Requests({ requests, onOpen }) {
  return (
    <Box sx={{ mb: 2 }}>
      <SectionTitle>Asked of other projects</SectionTitle>
      {requests.map(r => (
        <Paper key={r.run} variant="outlined" sx={{ p: 1, pl: 1.5, mt: 0.75 }}>
          <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Typography variant="body2" sx={{ flexGrow: 1 }}>
              #{r.task} {r.kind === 'question' ? 'Question to' : 'Work for'} <strong>{r.project}</strong> · {money(r.cost)}
            </Typography>
            <Chip size="small" color={STATUS_COLOR[r.status] || 'default'} label={r.status} />
            <Button size="small" onClick={() => onOpen(r.project, r.run)}>Open</Button>
          </Stack>
        </Paper>
      ))}
    </Box>
  );
}

function RunDetail({ project, run, onOpen, fail }) {
  const [pane, setPane] = useState('board');
  const tasks = useMemo(() => tasksOf(run.events), [run.events]);
  const live = isLive(run.status);
  const [sending, setSending] = useState(false);
  const act = async what => {
    setSending(true);
    try { await api('POST', `/projects/${project}/runs/${run.id}/${what}`); } catch (err) { fail(err); }
    setSending(false);
  };
  return (
    <Card>
      {live && run.status !== 'queued' && <LinearProgress color={run.status === 'running' ? 'primary' : 'warning'}
        variant={run.status === 'running' ? 'indeterminate' : 'determinate'} value={100} />}
      <CardContent>
        <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', mb: 0.5 }}>
          <SectionTitle>Run</SectionTitle>
          <Chip size="small" color={STATUS_COLOR[run.status] || 'default'}
            label={run.stopping ? 'stopping' : run.status} />
          <Box sx={{ flexGrow: 1 }} />
          {run.can_resume && (
            <Button size="small" variant="contained" startIcon={<PlayIcon />} disabled={sending}
              onClick={() => act('resume')}>Resume</Button>
          )}
          {(live || run.status === 'interrupted') && (
            <Button size="small" variant="outlined" color="error" startIcon={<StopIcon />}
              disabled={sending || run.stopping} onClick={() => act('stop')}>
              {run.status === 'queued' ? 'Remove from queue' : 'Stop'}
            </Button>
          )}
        </Stack>
        {run.sender && (
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <Typography variant="body2" color="text.secondary">
              {run.kind === 'question' ? 'Question' : 'Work requested'} by {run.sender}
            </Typography>
            {run.asked_by && <Button size="small" onClick={() => onOpen(run.asked_by.project, run.asked_by.run)}>Open that run</Button>}
          </Stack>
        )}
        <Typography sx={{ mb: 2, whiteSpace: run.sender ? 'pre-wrap' : undefined, overflowWrap: 'anywhere' }}>{run.goal}</Typography>

        {run.key_findings.length > 0 && !isLive(run.status) && (
          <Alert severity="error" sx={{ mb: 2, overflowWrap: 'anywhere' }}>
            <strong>Possible keys or passwords in files.</strong> Check these before you share or publish
            the work. A real key that was in a file should be replaced with a new one.
            {run.key_findings.map(f => (
              <div key={f.file + f.line}>{f.file}{f.line ? ', line ' + f.line : ''}: {f.what}</div>
            ))}
          </Alert>
        )}
        {run.note && <Alert severity="info" sx={{ mb: 2 }}>{run.note}</Alert>}
        {run.status === 'interrupted' && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            The backend stopped while this run was working. Finished steps are saved: Resume continues
            after the last one. Later runs of this project wait until you resume or stop it.
          </Alert>
        )}

        {run.pending.map(p => (
          <Gate key={p.id} project={project} runId={run.id} pending={p} fail={fail} />
        ))}

        {run.requests.length > 0 && <Requests requests={run.requests} onOpen={onOpen} />}

        <Tabs value={pane} onChange={(_, value) => setPane(value)}
          sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
          <Tab value="board" label={`Board (${tasks.length})`} />
          <Tab value="activity" label="Activity" />
          <Tab value="costs" label="Costs" />
        </Tabs>
        {/* Panes stay mounted so opened cards stay open when you switch back. */}
        <Box sx={{ display: pane === 'board' ? 'block' : 'none' }}><Board run={run} tasks={tasks} /></Box>
        <Box sx={{ display: pane === 'activity' ? 'block' : 'none' }}><Activity run={run} tasks={tasks} /></Box>
        <Box sx={{ display: pane === 'costs' ? 'block' : 'none' }}><Costs run={run} /></Box>

        {!live && run.status !== 'interrupted' && (
          <Box sx={{ mt: 3, pt: 2, borderTop: 1, borderColor: 'divider' }}>
            <SectionTitle>{run.status === 'done' ? 'Final result' : 'Run ' + run.status}</SectionTitle>
            <Alert severity={{ done: 'success', failed: 'error' }[run.status] || 'info'} icon={false}
              sx={{ mt: 1, '& .MuiAlert-message': { width: '100%', color: 'text.primary' } }}>
              <Markdown>{run.result ?? run.error ?? 'You stopped this run. Resume continues after its last finished step.'}</Markdown>
            </Alert>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 2, mb: 0.5 }}>
              Files changed in this run
            </Typography>
            <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap' }}>
              {run.files.map(f => <Chip key={f} size="small" variant="outlined" label={f} />)}
              {!run.files.length && <Typography variant="body2" color="text.secondary">None</Typography>}
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5, overflowWrap: 'anywhere' }}>
              Workspace: <code>{run.workspace}</code>
            </Typography>
          </Box>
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

  const loadRuns = useCallback(
    () => api('GET', `/projects/${name}/runs`).then(setRuns).catch(fail), [name, fail]);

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
    <Box sx={{ display: 'grid', gap: 3, alignItems: 'start',
               gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(300px, 360px) minmax(0, 1fr)' } }}>
      <Stack spacing={3}>
        {offline && <Alert severity="error">No connection to the backend. Trying again…</Alert>}
        <Card>
          <CardContent>
            <SectionTitle>New run</SectionTitle>
            {project.problem && (
              <Alert severity="warning" sx={{ my: 1 }}>This project cannot run yet: {project.problem}</Alert>
            )}
            <TextField sx={{ mt: 1.5 }} label="Goal" multiline minRows={4} value={goal}
              onChange={e => setGoal(e.target.value)} placeholder="Build a command line tool that..."
              helperText="Given to the head of the team. The team continues from what is already in the workspace." />
            <Button sx={{ mt: 1.5 }} variant="contained" startIcon={<PlayIcon />}
              disabled={!goal.trim() || !!project.problem} onClick={start}>
              {runs.some(r => isLive(r.status)) ? 'Add to queue' : 'Run'}
            </Button>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <SectionTitle>Runs</SectionTitle>
            <List dense disablePadding sx={{ mt: 1 }}>
              {runs.map(r => (
                <ListItemButton key={r.id} selected={r.id === runId} onClick={() => setRunId(r.id)}
                  sx={{ borderRadius: 2, alignItems: 'flex-start', gap: 1 }}>
                  <ListItemText primary={r.goal} secondary={`#${r.id} · ${money(r.cost)}` + (r.sender ? ` · ${r.kind} from ${r.sender}` : '')}
                    slotProps={{ primary: { sx: { display: '-webkit-box', WebkitLineClamp: 2,
                                                  WebkitBoxOrient: 'vertical', overflow: 'hidden' } } }} />
                  <Chip size="small" sx={{ mt: 0.75 }} color={STATUS_COLOR[r.status] || 'default'}
                    variant="outlined" label={r.status} />
                </ListItemButton>
              ))}
            </List>
            {!runs.length && <Typography color="text.secondary">None yet.</Typography>}
          </CardContent>
        </Card>
      </Stack>

      {run && run.id === runId
        ? <RunDetail key={run.id} project={name} run={run} onOpen={onOpen} fail={fail} />
        : (
          <Card>
            <CardContent>
              <SectionTitle>Run</SectionTitle>
              <Typography color="text.secondary">Start a run or pick a past one.</Typography>
            </CardContent>
          </Card>
        )}
    </Box>
  );
}
