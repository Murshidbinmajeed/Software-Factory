import React, { useEffect, useState } from 'react';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';

import { api } from './api.js';

export default function NewProjectDialog({ open, onClose, onCreated }) {
  const [templates, setTemplates] = useState([]);
  const [name, setName] = useState('');
  const [template, setTemplate] = useState('');
  const [workspace, setWorkspace] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setName(''); setWorkspace(''); setError('');
    api('GET', '/templates').then(list => {
      setTemplates(list);
      setTemplate(list.some(t => t.name === 'software-team') ? 'software-team' : '');
    }).catch(err => setError(err.message));
  }, [open]);

  const about = templates.find(t => t.name === template)?.about
    || 'No workers. You add each one yourself.';

  const create = async event => {
    event.preventDefault();
    try {
      await api('POST', '/projects', { name: name.trim(), template, workspace: workspace.trim() });
      onCreated(name.trim());
    } catch (err) { setError(err.message); }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <form onSubmit={create} autoComplete="off">
        <DialogTitle>New project</DialogTitle>
        <DialogContent>
          <Stack spacing={2.5} sx={{ pt: 1 }}>
            <TextField label="Name" value={name} onChange={e => setName(e.target.value)} autoFocus
              placeholder="my-app"
              helperText="Lowercase letters, digits, - and _. Used as the folder name." />
            <TextField select label="Team" value={template} onChange={e => setTemplate(e.target.value)}
              helperText={about} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
              {templates.map(t => <MenuItem key={t.name} value={t.name}>{t.name}</MenuItem>)}
              <MenuItem value="">No team yet</MenuItem>
            </TextField>
            <TextField label="Existing folder (optional)" value={workspace}
              onChange={e => setWorkspace(e.target.value)} placeholder="D:\code\my-app"
              helperText="Full path of a codebase the team should work in. Leave empty to start with a new, empty workspace." />
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="contained">Create</Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
