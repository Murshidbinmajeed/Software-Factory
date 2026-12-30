import React, { useEffect, useState } from 'react';
import { PlusIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

import { api, money } from './api.js';
import { Notice, PageTitle, StatusBadge, TaskProgress } from './parts.jsx';

// Every project as a card: who is in it, what it last did, what it cost.
// Opening one goes to its runs.

function ProjectCard({ name, info, current, onOpen }) {
  const last = info?.runs[0];
  const workers = info?.view.agents.length;
  return (
    <Card className={current ? 'ring-2 ring-primary/60' : ''}>
      <CardContent className="grid h-full content-between gap-3">
        <div className="grid gap-2">
          <div className="flex items-start justify-between gap-2">
            <h3 className="min-w-0 truncate text-base font-semibold">{name}</h3>
            {last && <StatusBadge status={last.status} />}
          </div>
          {info ? (
            <>
              <p className="text-muted-foreground">
                {workers} worker{workers === 1 ? '' : 's'} · {info.runs.length} run{info.runs.length === 1 ? '' : 's'} · {money(info.view.total_cost)} spent
              </p>
              <p className="line-clamp-2 [overflow-wrap:anywhere]">
                {last ? <><span className="text-muted-foreground">Last run: </span>{last.goal}</> : <span className="text-muted-foreground">No runs yet.</span>}
              </p>
              {last && <TaskProgress small done={last.tasks_done} total={last.tasks} status={last.status} />}
              {info.view.problem && <p className="text-xs text-warning">Cannot run yet: {info.view.problem}</p>}
            </>
          ) : <p className="text-muted-foreground">Loading…</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => onOpen(name, 'runs')}>Open</Button>
          <Button size="sm" variant="outline" onClick={() => onOpen(name, 'team')}>Team</Button>
          <Button size="sm" variant="ghost" onClick={() => onOpen(name, 'settings')}>Settings</Button>
        </div>
      </CardContent>
    </Card>
  );
}

export default function ProjectsTab({ projects, current, onOpen, onNew, fail }) {
  const [info, setInfo] = useState({}); // name -> {view, runs}
  const [search, setSearch] = useState('');
  const list = projects.join('\n');

  useEffect(() => {
    let here = true;
    for (const name of projects)
      Promise.all([api('GET', '/projects/' + name), api('GET', `/projects/${name}/runs`)])
        .then(([view, runs]) => { if (here) setInfo(all => ({ ...all, [name]: { view, runs } })); })
        .catch(fail);
    return () => { here = false; };
  }, [list]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = projects.filter(p => p.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <div className="grid gap-6">
      <PageTitle title="Projects" about="A project is a team and the folder it works in. Open one to give it goals and follow its runs.">
        <Button onClick={onNew}><PlusIcon data-icon="inline-start" />New project</Button>
      </PageTitle>
      {projects.length > 6 && (
        <Input className="max-w-sm" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search projects"
          aria-label="Search projects" />
      )}
      {!projects.length && <Notice>No projects yet. Choose New project to make the first one.</Notice>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map(name => (
          <ProjectCard key={name} name={name} info={info[name]} current={name === current} onOpen={onOpen} />
        ))}
      </div>
    </div>
  );
}
