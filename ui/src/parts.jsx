import React, { useId, useState } from 'react';
import { ChevronDownIcon, CircleCheckIcon, InfoIcon, OctagonXIcon, TriangleAlertIcon } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

// Small pieces that several screens share, built from the shadcn/ui components
// in components/ui.

// ---------- text ----------

// The heading of a screen, with what the screen is for and its main button.
export function PageTitle({ title, about, children }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="max-w-3xl">
        <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
        {about && <p className="mt-1 text-muted-foreground">{about}</p>}
      </div>
      {children}
    </div>
  );
}

// The small explanation under a field or a group of fields.
export function Hint({ className, ...rest }) {
  return <p className={cn('text-xs leading-normal text-muted-foreground [overflow-wrap:anywhere]', className)} {...rest} />;
}

// The heading of a group inside a form, such as "Tools".
export function GroupTitle({ children }) {
  return <p className="text-sm font-medium">{children}</p>;
}

export function Tip({ text, children }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent className="max-w-xs">{text}</TooltipContent>
    </Tooltip>
  );
}

// ---------- form fields ----------

// A label, the control it names, and a hint. The control is given the label's id.
export function Field({ label, hint, className, children }) {
  const id = useId();
  return (
    <div className={cn('grid min-w-0 content-start gap-1.5', className)}>
      <Label htmlFor={id}>{label}</Label>
      {React.cloneElement(children, { id })}
      {hint && <Hint>{hint}</Hint>}
    </div>
  );
}

// A list to choose one from: options are [value, text]. The component underneath
// cannot hold an empty value, so "" (nobody, the default) is passed on as NONE.
const NONE = '__none__';
export function Pick({ id, value, onChange, options, placeholder, disabled, className }) {
  const hasEmpty = options.some(([v]) => v === '');
  const out = v => (v === '' && hasEmpty ? NONE : v);
  return (
    <Select value={out(value)} onValueChange={v => onChange(v === NONE ? '' : v)} disabled={disabled}>
      <SelectTrigger id={id} className={cn('w-full min-w-0', className)}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      {/* "popper": the list opens under the field, instead of over it. */}
      <SelectContent position="popper">
        {options.map(([v, text]) => <SelectItem key={v} value={out(v)}>{text}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

// Chooses a model: the default, one of the known names, or any other name typed in.
// A program with no known names (opencode) gets the text field straight away.
const OTHER = '__other__';
export function ModelPick({ id, value, onChange, options, defaultText }) {
  const [typing, setTyping] = useState(false);
  if (typing || !options.length)
    return (
      <div className="flex gap-2">
        <Input id={id} autoFocus={typing} value={value} onChange={e => onChange(e.target.value)}
          placeholder={options.length ? 'Name of the model' : defaultText + ', or the name of a model'} />
        {options.length > 0 && <Button variant="outline" onClick={() => setTyping(false)}>Back to list</Button>}
      </div>
    );
  const known = value === '' || options.includes(value);
  return (
    <Pick id={id} value={value} onChange={next => {
        if (next !== OTHER) return onChange(next);
        setTyping(true);
        if (known) onChange(''); // start from an empty box, not from the name in the list
      }}
      options={[
        ['', defaultText],
        ...options.map(o => [o, o]),
        ...(known ? [] : [[value, value]]), // a name that was typed in earlier
        [OTHER, 'Another model…'],
      ]} />
  );
}

// A tick box with its text.
export function Tick({ label, checked, onChange, disabled }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <Checkbox checked={checked} onCheckedChange={() => onChange()} disabled={disabled} />
      {label}
    </label>
  );
}

// ---------- lists ----------

// A row of a list that can be selected: give it aria-current={true} when it is.
export const ROW = 'flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none transition-colors '
  + 'hover:bg-accent/60 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 '
  + 'aria-[current=true]:bg-accent aria-[current=true]:shadow-[inset_3px_0_0_var(--primary)]';

// ---------- buttons and menus ----------

// A button that opens a short list of actions: [text, Icon, action].
export function MenuButton({ label, icon: Icon, items, align = 'end', ...button }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button {...button}>
          {Icon && <Icon data-icon="inline-start" />}
          {label}
          <ChevronDownIcon data-icon="inline-end" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="w-auto min-w-48">
        {items.map(([text, ItemIcon, action]) => (
          <DropdownMenuItem key={text} onSelect={action}>
            <ItemIcon />
            {text}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ---------- messages ----------

const TONES = {
  info: [InfoIcon, 'border-info/40 bg-info/10', 'text-info!'],
  success: [CircleCheckIcon, 'border-success/40 bg-success/10', 'text-success!'],
  warning: [TriangleAlertIcon, 'border-warning/50 bg-warning/10', 'text-warning!'],
  error: [OctagonXIcon, 'border-destructive/50 bg-destructive/10', 'text-destructive!'],
};

// A message in a coloured box: info, success, warning or error.
export function Notice({ tone = 'info', title, icon = true, className, children }) {
  const [Icon, box, mark] = TONES[tone];
  return (
    <Alert className={cn(box, 'text-foreground', className)}>
      {icon && <Icon className={mark} />}
      {title && <AlertTitle>{title}</AlertTitle>}
      <AlertDescription className="text-foreground [overflow-wrap:anywhere]">{children}</AlertDescription>
    </Alert>
  );
}

const STATUS = {
  done: 'border-success/40 bg-success/10 text-success',
  failed: 'border-destructive/40 bg-destructive/10 text-destructive',
  running: 'border-info/40 bg-info/10 text-info',
  'waiting for you': 'border-warning/50 bg-warning/10 text-warning',
  interrupted: 'border-warning/50 bg-warning/10 text-warning',
};

// The state of a run: done, failed, running, ...
export function StatusBadge({ status, className }) {
  return <Badge variant="outline" className={cn(STATUS[status] || 'text-muted-foreground', className)}>{status}</Badge>;
}

// How far a run is: tasks that have reported back, out of the tasks handed out.
// `small` is the one-line form for lists; `children` adds detail after the count.
export function TaskProgress({ done, total, status, small, children }) {
  if (!total) return null;
  const percent = Math.round((done / total) * 100);
  // The bar's colour says how the run is doing, not only how far it is.
  const tone = { failed: '*:bg-destructive', stopped: '*:bg-muted-foreground', interrupted: '*:bg-warning',
                 'waiting for you': '*:bg-warning', done: '*:bg-success' }[status] || '';
  const bar = <Progress value={percent} aria-label={`${done} of ${total} tasks done`} className={cn(small ? 'h-1' : 'h-2', tone)} />;
  if (small)
    return (
      <span className="flex items-center gap-2">
        <span className="min-w-0 flex-1">{bar}</span>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{done}/{total}</span>
      </span>
    );
  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <p><span className="font-medium">{done} of {total} tasks done</span>{children}</p>
        <p className="font-medium tabular-nums">{percent}%</p>
      </div>
      {bar}
    </div>
  );
}

// ---------- dialogs ----------

const WIDTH = { sm: 'sm:max-w-md', md: 'sm:max-w-xl', lg: 'sm:max-w-3xl' };

// A dialog with a title, a body and its buttons. The whole of it is one form:
// onSubmit runs when a type="submit" button is used or Enter is pressed in a field.
export function Modal({ open = true, onClose, title, about, size = 'md', footer, onSubmit, children }) {
  const describe = about ? {} : { 'aria-describedby': undefined };
  return (
    <Dialog open={open} onOpenChange={next => { if (!next) onClose(); }}>
      <DialogContent {...describe} className={cn('max-h-[calc(100vh-2rem)] overflow-y-auto', WIDTH[size])}>
        <form className="grid min-w-0 gap-4" autoComplete="off"
          onSubmit={event => { event.preventDefault(); if (onSubmit) onSubmit(event); }}>
          <DialogHeader>
            <DialogTitle className="pr-8 leading-snug">{title}</DialogTitle>
            {about && <DialogDescription>{about}</DialogDescription>}
          </DialogHeader>
          {children}
          <DialogFooter>{footer}</DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// "Are you sure?" before something is deleted.
export function Confirm({ open, title, action, onConfirm, onClose, children }) {
  return (
    <AlertDialog open={open} onOpenChange={next => { if (!next) onClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription className="[overflow-wrap:anywhere]">{children}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>{action}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
