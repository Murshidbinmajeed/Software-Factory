import React from 'react';
import { ClipboardCheckIcon } from 'lucide-react';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

import { ROW, Tip } from './parts.jsx';

// "backend_lead" -> "BL"
const initials = name => name.split(/[_\-\s]+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();

// The lines that join a manager to its reports. Each report draws the piece of
// the vertical line beside it (::after) and its own elbow (::before); the last
// report's piece stops at the elbow, so the line never runs past the group.
const BRANCH = 'relative before:absolute before:-left-3 before:top-[26px] before:w-2.5 before:border-t before:border-border '
  + 'after:absolute after:-left-3 after:top-0 after:bottom-0 after:border-l after:border-border last:after:bottom-auto last:after:h-[26px]';

// One worker, with its reports below it.
function OrgNode({ agent, agents, selected, onSelect }) {
  const reports = agents.filter(a => a.reports_to === agent.name);
  const manages = reports.length > 0;
  const Row = onSelect ? 'button' : 'div';
  const row = onSelect
    ? { type: 'button', 'aria-current': agent.name === selected, onClick: () => onSelect(agent.name), className: cn(ROW, 'items-center gap-2.5') }
    : { className: 'flex items-center gap-2.5 px-2 py-1.5 text-sm' };
  return (
    <div>
      <Row {...row}>
        <Avatar>
          {/* Filled: has a team of its own. Outlined: does the work itself. */}
          <AvatarFallback className={cn('text-xs font-semibold',
            manages ? 'bg-primary text-primary-foreground' : 'bg-transparent')}>
            {initials(agent.name)}
          </AvatarFallback>
        </Avatar>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{agent.name}</span>
          <span className="block truncate text-muted-foreground">
            {agent.title}{agent.folder ? ' · ' + agent.folder + '/' : ''}
          </span>
        </span>
        {agent.approval && (
          <Tip text="Needs your approval">
            <span className="text-warning" aria-label="Needs your approval"><ClipboardCheckIcon className="size-4" /></span>
          </Tip>
        )}
        {manages && (
          <Tip text={`${reports.length} direct report${reports.length === 1 ? '' : 's'}`}>
            <Badge variant="secondary" className="px-1.5 tabular-nums">{reports.length}</Badge>
          </Tip>
        )}
      </Row>
      {manages && (
        // The line starts under the middle of the manager's picture.
        <div className="ml-6 pl-3">
          {reports.map(r => (
            <div key={r.name} className={BRANCH}>
              <OrgNode agent={r} agents={agents} selected={selected} onSelect={onSelect} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Workers drawn as an org chart. With onSelect, each can be picked; without, it is only shown.
export default function OrgTree({ agents, selected, onSelect }) {
  const names = new Set(agents.map(a => a.name));
  // Roots: the head, plus anyone whose manager does not exist (shown so they can be fixed).
  const roots = agents.filter(a => !a.reports_to || !names.has(a.reports_to));
  return (
    <div>
      {roots.map(a => <OrgNode key={a.name} agent={a} agents={agents} selected={selected} onSelect={onSelect} />)}
    </div>
  );
}
