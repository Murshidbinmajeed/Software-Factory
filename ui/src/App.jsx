import React, { useCallback, useEffect, useState } from 'react';
import Alert from '@mui/material/Alert';
import AppBar from '@mui/material/AppBar';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Container from '@mui/material/Container';
import FormControl from '@mui/material/FormControl';
import MenuItem from '@mui/material/MenuItem';
import Select from '@mui/material/Select';
import Snackbar from '@mui/material/Snackbar';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Toolbar from '@mui/material/Toolbar';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { useColorScheme } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import DarkModeIcon from '@mui/icons-material/DarkModeOutlined';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';
import ExtensionIcon from '@mui/icons-material/ExtensionOutlined';
import HubIcon from '@mui/icons-material/Hub';
import LightModeIcon from '@mui/icons-material/LightModeOutlined';
import PlayIcon from '@mui/icons-material/PlayCircleOutlined';
import SystemIcon from '@mui/icons-material/SettingsBrightnessOutlined';

import { api } from './api.js';
import McpTab from './McpTab.jsx';
import NewProjectDialog from './NewProjectDialog.jsx';
import RunsTab from './RunsTab.jsx';
import TeamTab from './TeamTab.jsx';

function ThemeSwitch() {
  const { mode, setMode } = useColorScheme();
  if (!mode) return null; // not known until the page has loaded
  return (
    <ToggleButtonGroup size="small" exclusive value={mode} aria-label="Theme"
      onChange={(_, value) => value && setMode(value)}>
      <ToggleButton value="light" aria-label="Light theme">
        <Tooltip title="Light"><LightModeIcon fontSize="small" /></Tooltip>
      </ToggleButton>
      <ToggleButton value="system" aria-label="Follow system theme">
        <Tooltip title="Follow system"><SystemIcon fontSize="small" /></Tooltip>
      </ToggleButton>
      <ToggleButton value="dark" aria-label="Dark theme">
        <Tooltip title="Dark"><DarkModeIcon fontSize="small" /></Tooltip>
      </ToggleButton>
    </ToggleButtonGroup>
  );
}

export default function App() {
  const [backends, setBackends] = useState([]);
  const [projects, setProjects] = useState([]);
  const [name, setName] = useState(null); // the selected project
  const [project, setProject] = useState(null); // its workers and settings
  const [servers, setServers] = useState([]); // MCP servers
  const [tab, setTab] = useState('team');
  const [openRun, setOpenRun] = useState(null); // {project, run}: a run opened from another project
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState(null);

  const notify = useCallback((message, severity = 'success') => setToast({ message, severity }), []);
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

  // Again on every visit: it also says which workers use each server.
  useEffect(() => { loadServers().catch(fail); }, [tab, loadServers, fail]);

  useEffect(() => {
    api('GET', '/backends').then(setBackends).then(() => loadProjects()).catch(fail);
  }, [loadProjects, fail]);

  useEffect(() => {
    setProject(null);
    reloadProject().catch(fail);
  }, [reloadProject, fail]);

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default' }}>
      <AppBar position="sticky" color="inherit" elevation={0}
        sx={{ borderBottom: 1, borderColor: 'divider', bgcolor: 'background.paper' }}>
        <Toolbar sx={{ gap: 2, flexWrap: 'wrap' }}>
          <HubIcon color="primary" />
          <Typography variant="h6" component="h1" sx={{ mr: 1 }}>Orchestrator</Typography>

          <FormControl sx={{ minWidth: 180 }}>
            <Select value={name || ''} displayEmpty onChange={e => { setOpenRun(null); setName(e.target.value); }}
              inputProps={{ 'aria-label': 'Project' }}>
              {!projects.length && <MenuItem value="" disabled>No projects yet</MenuItem>}
              {projects.map(p => <MenuItem key={p} value={p}>{p}</MenuItem>)}
            </Select>
          </FormControl>
          <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
            New project
          </Button>

          <Tabs value={tab} onChange={(_, value) => setTab(value)} sx={{ ml: 'auto' }}>
            <Tab value="team" icon={<GroupsIcon />} iconPosition="start" label="Team" />
            <Tab value="runs" icon={<PlayIcon />} iconPosition="start" label="Runs" />
            <Tab value="mcp" icon={<ExtensionIcon />} iconPosition="start" label="MCP servers" />
          </Tabs>
          <ThemeSwitch />
        </Toolbar>
      </AppBar>

      <Container maxWidth="xl" sx={{ py: 3 }}>
        {tab === 'mcp' && <McpTab servers={servers} reload={loadServers} notify={notify} fail={fail} />}
        {!name && tab !== 'mcp' && (
          <Alert severity="info">No projects yet. Create one with “New project”.</Alert>
        )}
        {name && project && project.name === name && (
          // Both tabs stay mounted, so a run keeps updating while you edit the team.
          <>
            <Box sx={{ display: tab === 'team' ? 'block' : 'none' }}>
              <TeamTab project={project} projects={projects} backends={backends} servers={servers} reload={reloadProject}
                onDeleted={async deleted => {
                  await loadProjects().catch(fail);
                  notify('Project ' + deleted + ' deleted');
                }}
                notify={notify} fail={fail} />
            </Box>
            <Box sx={{ display: tab === 'runs' ? 'block' : 'none' }}>
              <RunsTab key={name + '/' + (openRun?.project === name ? openRun.run : '')} project={project}
                initialRun={openRun?.project === name ? openRun.run : null}
                onOpen={(other, run) => { setOpenRun({ project: other, run }); setName(other); }} reload={reloadProject} fail={fail} />
            </Box>
          </>
        )}
      </Container>

      <NewProjectDialog open={creating} onClose={() => setCreating(false)}
        onCreated={async created => {
          setCreating(false);
          await loadProjects(created).catch(fail);
          setTab('team');
          notify('Project ' + created + ' created');
        }} />

      <Snackbar open={!!toast} autoHideDuration={toast?.severity === 'error' ? 8000 : 3000}
        onClose={() => setToast(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
        {toast ? (
          <Alert severity={toast.severity} variant="filled" onClose={() => setToast(null)}>
            {toast.message}
          </Alert>
        ) : undefined}
      </Snackbar>
    </Box>
  );
}
