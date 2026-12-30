import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeftIcon, CheckIcon, ChevronDownIcon, MonitorIcon, MoonIcon, NetworkIcon, PlusIcon, SunIcon } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Toaster } from '@/components/ui/sonner';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useTheme } from '@/lib/theme';

import { api } from './api.js';
import DocsTab from './DocsTab.jsx';
import LibraryTab from './LibraryTab.jsx';
import McpTab from './McpTab.jsx';
import NewProjectDialog from './NewProjectDialog.jsx';
import ProjectsTab from './ProjectsTab.jsx';
import { Tip } from './parts.jsx';
import RunsTab from './RunsTab.jsx';
import SettingsTab from './SettingsTab.jsx';
import SkillsTab from './SkillsTab.jsx';
import TeamTab from './TeamTab.jsx';

// The top bar. "Projects" is the list of projects, and also lit while one of them is open.
const TABS = [['projects', 'Projects'], ['library', 'Library'], ['mcp', 'MCP servers'], ['skills', 'Skills'], ['docs', 'Docs']];
// The parts of one open project, in the bar below the top bar.
const PROJECT_TABS = [['runs', 'Runs'], ['team', 'Team'], ['settings', 'Settings']];
const inProject = tab => PROJECT_TABS.some(([value]) => value === tab);

// The open tab is kept in the address (#team), so a reload stays on it.
const tabInAddress = () => {
  const wanted = window.location.hash.slice(1);
  return [...TABS, ...PROJECT_TABS].some(([value]) => value === wanted) ? wanted : 'projects';
};

// White on the teal bar, in both colour schemes.
const ON_BAR = 'text-white hover:bg-white/15 hover:text-white aria-expanded:bg-white/15 aria-expanded:text-white '
  + 'dark:hover:bg-white/15 focus-visible:border-white focus-visible:ring-white/40';

const THEMES = { system: ['Same as the computer', MonitorIcon], light: ['Light', SunIcon], dark: ['Dark', MoonIcon] };

function ThemeSwitch() {
  const { theme, setTheme } = useTheme();
  const names = Object.keys(THEMES);
  const [label, Icon] = THEMES[theme];
  return (
    <Tip text={`Theme: ${label}. Click to change.`}>
      <Button variant="ghost" size="icon" className={ON_BAR} aria-label={`Theme: ${label}. Change theme.`}
        onClick={() => setTheme(names[(names.indexOf(theme) + 1) % names.length])}>
        <Icon />
      </Button>
    </Tip>
  );
}

// Switches between projects without going back to the list. Only shown inside a project.
function ProjectMenu({ projects, name, onPick, onNew }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" aria-label="Project" className="min-w-44 justify-between font-semibold">
          <span className="truncate">{name}</span>
          <ChevronDownIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-44">
        {projects.map(p => (
          <DropdownMenuItem key={p} onSelect={() => onPick(p)}>
            <CheckIcon className={p === name ? '' : 'invisible'} />
            {p}
          </DropdownMenuItem>
        ))}
        {projects.length > 0 && <DropdownMenuSeparator />}
        <DropdownMenuItem onSelect={onNew}>
          <PlusIcon />
          New project
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export default function App() {
  const [backends, setBackends] = useState([]);
  const [projects, setProjects] = useState([]);
  const [name, setName] = useState(null); // the selected project
  const [project, setProject] = useState(null); // its workers and settings
  const [servers, setServers] = useState([]); // MCP servers
  const [skills, setSkills] = useState([]);
  const [tab, setTabOnly] = useState(tabInAddress);
  const [openRun, setOpenRun] = useState(null); // {project, run}: a run opened from another project
  const [creating, setCreating] = useState(false);
  const [loaded, setLoaded] = useState(false); // the list of projects has arrived

  const setTab = useCallback(value => {
    setTabOnly(value);
    window.history.replaceState(null, '', '#' + value);
  }, []);
  useEffect(() => {
    const follow = () => setTabOnly(tabInAddress());
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);

  // A short message at the bottom of the page: 'success', 'info' or 'error'.
  const notify = useCallback((message, severity = 'success') => {
    const show = toast[severity] || toast.success;
    show(message, { duration: severity === 'error' ? 8000 : 3000 });
  }, []);
  const fail = useCallback(err => notify(err.message, 'error'), [notify]);

  const loadProjects = useCallback(async select => {
    const names = await api('GET', '/projects');
    setProjects(names);
    setName(current => {
      const wanted = select || current || localStorage.getItem('project');
      return names.includes(wanted) ? wanted : names[0] || null;
    });
  }, []);

  const reloadProject = useCallback(async () => {
    if (!name) return setProject(null);
    localStorage.setItem('project', name);
    setProject(await api('GET', '/projects/' + name));
  }, [name]);

  const loadServers = useCallback(async () => setServers(await api('GET', '/mcp')), []);

  const loadSkills = useCallback(async () => setSkills(await api('GET', '/skills')), []);

  // Again on every visit: they also say which workers use each of them.
  useEffect(() => { loadServers().catch(fail); loadSkills().catch(fail); }, [tab, loadServers, loadSkills, fail]);

  useEffect(() => {
    api('GET', '/backends').then(setBackends).then(() => loadProjects()).then(() => setLoaded(true)).catch(fail);
  }, [loadProjects, fail]);

  useEffect(() => {
    setProject(null);
    reloadProject().catch(fail);
  }, [reloadProject, fail]);

  const pickProject = value => { setOpenRun(null); setName(value); };
  const openProject = (value, part) => { pickProject(value); setTab(part); };
  // A project's page without a project (none yet, or it was deleted): back to the list.
  useEffect(() => { if (loaded && inProject(tab) && !name) setTab('projects'); }, [loaded, tab, name, setTab]);
  const shown = value => (tab === value ? '' : 'hidden');

  return (
    <div className="min-h-screen bg-background text-sm">
      <header className="sticky top-0 z-40 bg-brand text-white">
        <div className="mx-auto flex min-h-14 max-w-screen-2xl flex-wrap items-center gap-x-4 gap-y-1 px-4 sm:px-6">
          <NetworkIcon className="size-5" aria-hidden />
          <h1 className="text-base font-semibold tracking-tight">Orchestrator</h1>

          <nav aria-label="Sections" className="order-last flex w-full flex-wrap md:order-none md:ml-auto md:w-auto">
            {TABS.map(([value, label]) => (
              <button key={value} type="button"
                aria-current={tab === value || (value === 'projects' && inProject(tab)) ? 'page' : undefined}
                onClick={() => setTab(value)}
                className="relative h-10 shrink-0 px-3 text-sm md:h-14 font-medium text-white/70 outline-none transition-colors
                  after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-white after:opacity-0
                  hover:text-white focus-visible:bg-white/15 aria-[current=page]:text-white aria-[current=page]:after:opacity-100">
                {label}
              </button>
            ))}
          </nav>
          <span className="ml-auto md:ml-0"><ThemeSwitch /></span>
        </div>
      </header>

      {inProject(tab) && name && (
        <div className="border-b bg-card">
          <div className="mx-auto flex max-w-screen-2xl flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 sm:px-6">
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setTab('projects')}>
              <ArrowLeftIcon data-icon="inline-start" />All projects
            </Button>
            <ProjectMenu projects={projects} name={name} onPick={pickProject} onNew={() => setCreating(true)} />
            <Tabs value={tab} onValueChange={setTab} className="ml-auto">
              <TabsList>
                {PROJECT_TABS.map(([value, label]) => <TabsTrigger key={value} value={value} className="px-4">{label}</TabsTrigger>)}
              </TabsList>
            </Tabs>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-screen-2xl px-4 py-6 sm:px-6">
        {tab === 'projects' && (
          <ProjectsTab projects={projects} current={name} onOpen={openProject} onNew={() => setCreating(true)} fail={fail} />
        )}
        {tab === 'library' && (
          <LibraryTab projects={projects} backends={backends} servers={servers} skills={skills} notify={notify} fail={fail}
            // The open project got a worker or a team: show it on its Team tab.
            onAssigned={changed => { if (changed === name) reloadProject().catch(fail); }} />
        )}
        {tab === 'mcp' && <McpTab servers={servers} reload={loadServers} notify={notify} fail={fail} />}
        {tab === 'skills' && <SkillsTab skills={skills} reload={loadSkills} notify={notify} fail={fail} />}
        {tab === 'docs' && <DocsTab onGo={setTab} />}
        {name && project && project.name === name && (
          // All three stay mounted, so a run keeps updating while you edit the team.
          <>
            <div className={shown('runs')}>
              <RunsTab key={name + '/' + (openRun?.project === name ? openRun.run : '')} project={project}
                initialRun={openRun?.project === name ? openRun.run : null}
                onOpen={(other, run) => { setOpenRun({ project: other, run }); setName(other); }} reload={reloadProject} fail={fail} />
            </div>
            <div className={shown('team')}>
              <TeamTab project={project} backends={backends} servers={servers} skills={skills} reload={reloadProject}
                notify={notify} fail={fail} />
            </div>
            <div className={shown('settings')}>
              <SettingsTab project={project} projects={projects} backends={backends} reload={reloadProject}
                onDeleted={async deleted => {
                  setTab('projects');
                  await loadProjects().catch(fail);
                  notify('Project ' + deleted + ' deleted');
                }}
                notify={notify} fail={fail} />
            </div>
          </>
        )}
      </main>

      <NewProjectDialog open={creating} onClose={() => setCreating(false)}
        onCreated={async created => {
          setCreating(false);
          await loadProjects(created).catch(fail);
          setTab('team');
          notify('Project ' + created + ' created');
        }} />

      <Toaster position="bottom-center" richColors closeButton />
    </div>
  );
}
