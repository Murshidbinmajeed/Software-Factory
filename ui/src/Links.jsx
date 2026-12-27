import React, { useState } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import FormControlLabel from '@mui/material/FormControlLabel';
import FormHelperText from '@mui/material/FormHelperText';
import List from '@mui/material/List';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemText from '@mui/material/ListItemText';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import AddLinkIcon from '@mui/icons-material/AddLink';

import { api } from './api.js';

function LinkDialog({ project, link, free, onClose, onDone }) {
  const isNew = !link.project;
  const [form, setForm] = useState({ ...link, project: link.project || free[0] || '' });
  const [error, setError] = useState('');
  const url = `/projects/${project.name}/links/${form.project}`;
  const act = async (method, body, text) => {
    try { await api(method, url, body); await onDone(text); } catch (err) { setError(err.message); }
  };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{isNew ? `Let ${project.name} ask another project` : `${project.name} may ask ${form.project}`}</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ mt: 1 }}>
          {isNew && (
            <TextField select label="Project" value={form.project}
              onChange={e => setForm({ ...form, project: e.target.value })}>
              {free.map(p => <MenuItem key={p} value={p}>{p}</MenuItem>)}
            </TextField>
          )}
          <TextField label="What it is, and what to ask it for" value={form.description}
            onChange={e => setForm({ ...form, description: e.target.value })}
            placeholder="The payments service: its API and refunds"
            helperText="The head and the team leads read this to decide when to ask." />
          <FormControlLabel
            control={<Switch checked={form.approval} onChange={e => setForm({ ...form, approval: e.target.checked })} />}
            label={
              <Box>
                <Typography>Ask me before work is requested</Typography>
                <FormHelperText sx={{ m: 0 }}>
                  Work costs money and changes files in {form.project || 'the other project'}. Questions only
                  read there, and are always sent without asking you.
                </FormHelperText>
              </Box>
            } />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {!isNew && <Button color="error" sx={{ mr: 'auto' }}
          onClick={() => act('DELETE', undefined, 'Link removed')}>Remove link</Button>}
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!form.project}
          onClick={() => act('PUT', { description: form.description, approval: form.approval }, 'Link saved')}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

export default function Links({ project, projects, reload, notify }) {
  const [editing, setEditing] = useState(null);
  const free = projects.filter(p => p !== project.name && !project.links.some(l => l.project === p));
  return (
    <Card>
      <CardContent>
        <Typography variant="overline" color="text.secondary" component="h2">Linked projects</Typography>
        {project.links.length > 0 && (
          <List dense disablePadding sx={{ my: 1 }}>
            {project.links.map(l => (
              <ListItemButton key={l.project} onClick={() => setEditing(l)} sx={{ borderRadius: 2, gap: 1 }}>
                <ListItemText primary={'May ask ' + l.project} secondary={l.description || 'No description'} />
                <Chip size="small" variant="outlined" color={l.approval ? 'warning' : 'default'}
                  label={l.approval ? 'work needs approval' : 'work is sent directly'} />
              </ListItemButton>
            ))}
          </List>
        )}
        <Typography variant="body2" color="text.secondary" sx={{ my: 1 }}>
          {project.asked_by.length ? `Can be asked by: ${project.asked_by.join(', ')}. ` : ''}
          {project.links.length ? '' : 'A linked project can be asked questions, and asked to do work, by the head and team leads of this one.'}
        </Typography>
        <Button variant="outlined" startIcon={<AddLinkIcon />} disabled={!free.length}
          onClick={() => setEditing({ project: '', description: '', approval: true })}>
          {free.length || project.links.length ? 'Link a project' : 'Link a project (there is no other yet)'}
        </Button>
      </CardContent>
      {editing && (
        <LinkDialog project={project} link={editing} free={free} onClose={() => setEditing(null)}
          onDone={async text => { await reload(); setEditing(null); notify(text); }} />
      )}
    </Card>
  );
}
