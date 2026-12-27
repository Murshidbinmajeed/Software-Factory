import React, { useEffect, useState } from 'react';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import List from '@mui/material/List';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemText from '@mui/material/ListItemText';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';

import { api } from './api.js';

// Adds a ready-made team, a lead with its people, to the project.
export function AddTeamDialog({ open, project, onClose, onAdded }) {
  const [teams, setTeams] = useState([]);
  const [picked, setPicked] = useState(0);
  const [under, setUnder] = useState('');
  const [error, setError] = useState('');
  const head = project.agents.find(a => !a.reports_to);
  const load = () => api('GET', '/teams').then(list => { setTeams(list); setPicked(0); })
    .catch(err => setError(err.message));
  useEffect(() => { if (open) { setError(''); setUnder(head?.name || ''); load(); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const team = teams[picked];

  const add = async () => {
    try {
      const { lead } = await api('POST', `/projects/${project.name}/teams`,
        { team: team.name, source: team.source, under });
      onAdded(lead);
    } catch (err) { setError(err.message); }
  };
  const remove = async () => {
    try { await api('DELETE', '/teams/' + team.name); await load(); } catch (err) { setError(err.message); }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Add a team</DialogTitle>
      <DialogContent>
        <List dense sx={{ maxHeight: 380, overflow: 'auto' }}>
          {teams.map((t, i) => (
            <ListItemButton key={t.source + '/' + t.name} selected={i === picked}
              onClick={() => setPicked(i)} sx={{ borderRadius: 2, gap: 1 }}>
              <ListItemText primary={t.name}
                secondary={(t.about ? t.about + ' ' : '') + '(' + t.agents.map(a => a.title).join(', ') + ')'} />
              {t.source === 'library' && <Chip size="small" variant="outlined" color="primary" label="yours" />}
            </ListItemButton>
          ))}
        </List>
        <Stack spacing={2} sx={{ mt: 2 }}>
          {project.agents.length > 0 ? (
            <TextField select label="Its lead reports to" value={under} onChange={e => setUnder(e.target.value)}>
              {project.agents.map(a => <MenuItem key={a.name} value={a.name}>{a.name} ({a.title})</MenuItem>)}
            </TextField>
          ) : <Alert severity="info">This project has no workers yet, so the team's lead becomes its head.</Alert>}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {team?.source === 'library' && (
          <Button color="error" onClick={remove} sx={{ mr: 'auto' }}>Remove from library</Button>
        )}
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!team} onClick={add}>Add team</Button>
      </DialogActions>
    </Dialog>
  );
}

// Saves a worker and everyone below it for use in other projects.
export function SaveTeamDialog({ lead, project, onClose, onSaved }) {
  const [name, setName] = useState('');
  const [about, setAbout] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (lead) { setName(lead.replace(/[_-]?lead$/, '') || lead); setAbout(''); setError(''); }
  }, [lead]);
  const save = async event => {
    event.preventDefault();
    try {
      await api('PUT', '/teams/' + encodeURIComponent(name.trim()), { project: project.name, lead, about });
      onSaved(name.trim());
    } catch (err) { setError(err.message); }
  };
  return (
    <Dialog open={!!lead} onClose={onClose} fullWidth maxWidth="xs">
      <form onSubmit={save} autoComplete="off">
        <DialogTitle>Save {lead} and everyone below it as a team</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField autoFocus label="Team name" value={name} onChange={e => setName(e.target.value)}
              helperText="Any project can then add it. A saved team with this name is replaced." />
            <TextField label="What it is for" value={about} onChange={e => setAbout(e.target.value)} />
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="contained">Save team</Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
