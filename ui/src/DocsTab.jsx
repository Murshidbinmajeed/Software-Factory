import React, { useState } from 'react';
import { ArrowRightIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

import { Notice, ROW } from './parts.jsx';

// The guides. Each is: what it is for, numbered steps ([what to do, details]),
// things worth knowing, and the tab where it happens.
const GUIDES = [
  {
    id: 'start',
    title: 'Get started',
    about: 'A project is a team of AI workers and the folder they work in. You give the team a goal; the head splits it up, the others do the work, and the result comes back to you.',
    steps: [
      ['Create a project', 'On the Projects tab choose New project. Give it a name and pick a team, such as software-team.'],
      ['Look at the team', 'On the Team tab, select a worker to see its role and tools. Change what you like, then Save.'],
      ['Set a budget', 'On the Settings tab, set a budget and a call limit per run. A run stops when it reaches either.'],
      ['Give a goal', 'On the Runs tab, write what you want and choose Run. Start small: every turn of a worker is a paid call, or counts toward your plan.'],
      ['Follow the run', 'Board shows each task and who has it, Activity shows every message, Costs shows what each worker used. Stop ends a run; Resume continues it after its last finished step.'],
      ['Answer approvals', 'When a worker needs your approval, the run waits and shows the result. Approve it, or write what should change and send it back.'],
      ['Read the result', 'A finished run shows the final result, the files that changed and the workspace folder they are in.'],
    ],
    notes: [
      'The workspace is kept between runs, so the next goal continues from what is already there.',
      'After each run the changed files are checked for keys and passwords. Findings are shown on the run.',
    ],
    go: ['projects', 'Open Projects'],
  },
  {
    id: 'worker',
    title: 'Create a new agent',
    about: 'An agent is called a worker here. Each worker has a manager, a role, and its own tools.',
    steps: [
      ['Start a new worker', 'For one project: on the Team tab choose Add, then New worker. To keep it for every project, make it on the Library tab instead and add it to projects from there.'],
      ['Name it', 'Name is a short id such as designer; its manager uses it to hand out tasks. Title is the job title others see.'],
      ['Choose its manager', 'Reports to decides where it sits in the team. Only its manager can give it tasks.'],
      ['Say what it does', 'One line. The manager reads this to decide who gets a task, so make it specific.'],
      ['Write the role', 'Plain English: how the worker should think and work, what it must produce, and what it must not do.'],
      ['Tick its tools', 'Read, Glob and Grep let it look at files; Write and Edit let it change them. A manager that only delegates needs no tools.'],
      ['Allow commands', 'If you tick Bash, WebSearch or WebFetch, list what is allowed, such as Bash(python *). Anything not listed is refused.'],
      ['Save', 'The worker appears in the team and can be given tasks in the next run.'],
    ],
    notes: [
      'Needs my approval holds every result of this worker until you accept it.',
      'Runs on and Model choose the agent program (Claude Code, Codex or opencode) and its model for this worker alone. More settings holds skills, MCP servers and a team folder.',
      'More, then Save to library keeps a worker for use in other projects.',
    ],
    go: ['team', 'Open Team'],
  },
  {
    id: 'team',
    title: 'Create a new team',
    about: 'A team is a lead with the workers below it. You can add a ready-made one, or build your own and save it.',
    steps: [
      ['Add a team from the library', 'On the Team tab choose Add, then Team from the library. There are ready-made teams for frontend, backend, database, AI and DevOps, and the ones you made on the Library tab.'],
      ['Choose where it goes', 'Pick who the team\u2019s lead reports to, usually the head of the project. Then choose Add team.'],
      ['Or build your own', 'Create a lead with New worker, then create its workers with Reports to set to that lead.'],
      ['Give it a folder', 'Open the lead, then More settings, and set Team folder, such as backend. The lead and everyone below it then write only there and in the shared docs/ folder.'],
      ['Save it for reuse', 'Open the lead and choose More, then Save as team. It is then in the Library, and any project can add it.'],
    ],
    notes: [
      'For a whole new team in a project of its own, choose New project and pick a team there.',
      'When several teams must fit together, the head has one of them write the agreement in docs/contracts/ first, and the others build against it.',
    ],
    go: ['team', 'Open Team'],
  },
  {
    id: 'library',
    title: 'Keep workers and teams ready (Library)',
    about: 'The Library holds workers and teams that belong to no project. You build them once, then add them to any project when it needs them. For example: a research team first, and when its findings are final, a software team in the same project.',
    steps: [
      ['Make a worker', 'On the Library tab choose New worker. Give it a name, title, role and tools, as on the Team tab, and Save. The ready-made workers are listed too; saving one keeps your own copy.'],
      ['Make a team', 'Switch to Teams and choose New team. Add workers from the library, and choose for each who it reports to. Exactly one, the lead, reports to nobody.'],
      ['Start a project with a team', 'Choose New project and pick a ready-made team or one of yours. Or pick No team yet and add what you need afterwards.'],
      ['Add a team to a project later', 'On the Library tab open the team and choose Add to a project, then pick the project and who the team’s lead reports to. The same is on the project’s Team tab: Add, then Team from the library.'],
      ['Add a single worker', 'Open the worker in the Library and choose Add to a project. Or on the Team tab: Add, then Worker from the library.'],
      ['Run', 'The project’s head can give tasks to the new team’s lead from the next run on. The work of the earlier team is still in the workspace.'],
    ],
    notes: [
      'A project gets its own copy. Changing a worker in the project does not change the library, and changing the library does not change projects that already have a copy.',
      'To put a worker you changed in a project back in the library, open it on the Team tab and choose More, then Save to library. Save as team does the same for a lead and everyone below it.',
      'Names that are already used in the project get a number, such as tech_lead_2.',
    ],
    go: ['library', 'Open Library'],
  },
  {
    id: 'mcp',
    title: 'Connect outside tools (MCP)',
    about: 'MCP servers give workers tools they were not built with, such as a browser, GitHub or a database. You add a server once, for all projects, and then give it to the workers that need it.',
    steps: [
      ['Add the server', 'On the MCP servers tab choose Add server.'],
      ['Paste its configuration', 'Most MCP servers publish a JSON snippet to copy. Paste it in the first field and the rest is filled in. You can also fill in the fields by hand.'],
      ['Choose the kind', 'Program on this computer needs a command and its arguments, such as npx and the package name. Web address needs the server\u2019s HTTP address.'],
      ['Add its keys', 'Put keys in Environment variables (for a program) or Headers (for a web address), never in the arguments. ${NAME} takes the value from an environment variable of this computer.'],
      ['Test it', 'Save, then choose Test connection on the server\u2019s card. It lists the tools the server offers.'],
      ['Give it to a worker', 'On the Team tab open a worker, then More settings, tick the server under MCP servers, and Save.'],
    ],
    notes: [
      'Keys are saved encrypted and are never given to the workers. Calls go through the platform, which adds the key and blanks it out of what comes back.',
      'A worker may use every tool of a server you tick, without asking. Every tool call is recorded in the run\u2019s Activity.',
      'Servers that use the old SSE connection are not supported. Use their HTTP address.',
    ],
    go: ['mcp', 'Open MCP servers'],
  },
  {
    id: 'skills',
    title: 'Import skills',
    about: 'A skill is a set of instructions for one kind of work, such as how to review code or how to write a release note. If you already use skills with Claude Code, you can import them and give them to single workers.',
    steps: [
      ['Open the Skills tab', 'Choose Add skill.'],
      ['Import from this computer', 'The skills in your Claude Code folder (.claude/skills in your home folder) are listed by themselves. To look elsewhere, give a folder that holds a SKILL.md, or folders that do, and choose Look.'],
      ['Or upload a file', 'Choose Upload a SKILL.md file, check what was read, and Save. Use this when the platform runs in containers, where it cannot see your folders.'],
      ['Or write one', 'Choose Write a new one. Give it a name, say when to use it, and write the instructions.'],
      ['Give it to a worker', 'On the Team tab open a worker, then More settings, tick the skill under Skills, and Save.'],
      ['Run', 'The worker is given the skill with its first task of a run, and follows it when a task fits.'],
    ],
    notes: [
      'Only the instructions (SKILL.md) are imported. Scripts and other files in a skill\u2019s folder are not: workers get the text only.',
      'Skills work with every agent program, because they are sent as text.',
      'Every worker with a skill is sent all of it, so give a skill only to the workers that need it.',
      'Importing copies the skill. Later changes to the file do not reach the platform until you import it again.',
    ],
    go: ['skills', 'Open Skills'],
  },
  {
    id: 'existing',
    title: 'Work on an existing project',
    about: 'Point a team at a codebase you already have, and it works in that folder instead of an empty one.',
    steps: [
      ['Save your work first', 'Commit or back up the folder. The team changes files in place, and a commit lets you review and undo what it did.'],
      ['Create the project', 'Choose New project, pick a team, and put the full path of your codebase in Existing folder, such as D:\\code\\my-app.'],
      ['Or change a project you have', 'On the Settings tab, set Workspace folder to that path and Save settings.'],
      ['Fit the team to the code', 'On the Team tab, name your language, framework and test command in the roles, and allow only the commands the team needs, such as Bash(npm test).'],
      ['Start with a look', 'Give a first goal that changes nothing, such as \u201cRead the code and write docs/overview.md: how it is built and how to run its tests.\u201d'],
      ['Then give real work', 'Ask for one change at a time and say how you will judge it. The team looks at what is there before it builds.'],
    ],
    notes: [
      'A worker that may run commands runs them as you, and can reach other files on this computer. Allow only what it needs.',
      'Real keys belong in a .env file that you fill in yourself. The workers\u2019 file tools cannot open it.',
      'In containers, the platform does not see folders on your computer. Run it directly to work on an existing folder.',
    ],
    go: ['settings', 'Open Settings'],
  },
];

export default function DocsTab({ onGo }) {
  const [open, setOpen] = useState(GUIDES[0].id);
  const guide = GUIDES.find(g => g.id === open);
  return (
    <div className="grid items-start gap-6 md:grid-cols-[minmax(240px,300px)_minmax(0,1fr)]">
      <Card>
        <CardContent className="grid gap-3">
          <h2 className="text-base font-medium">Guides</h2>
          <nav aria-label="Guides">
            {GUIDES.map(g => (
              <button type="button" key={g.id} aria-current={g.id === open} onClick={() => setOpen(g.id)}
                className={ROW + ' font-medium'}>
                {g.title}
              </button>
            ))}
          </nav>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="grid max-w-4xl gap-6">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">{guide.title}</h2>
            <p className="mt-1 text-muted-foreground">{guide.about}</p>
          </div>

          <ol className="grid gap-4">
            {guide.steps.map(([what, details], i) => (
              <li key={what} className="flex gap-3">
                <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
                  {i + 1}
                </span>
                <div>
                  <p className="font-medium">{what}</p>
                  <p className="text-muted-foreground">{details}</p>
                </div>
              </li>
            ))}
          </ol>

          <Notice title="Good to know" icon={false}>
            <ul className="mt-1 grid list-disc gap-1 pl-5">
              {guide.notes.map(note => <li key={note}>{note}</li>)}
            </ul>
          </Notice>

          <div>
            <Button onClick={() => onGo(guide.go[0])}>{guide.go[1]}<ArrowRightIcon data-icon="inline-end" /></Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
