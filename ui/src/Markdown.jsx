import React from 'react';
import ReactMarkdown from 'react-markdown';

import { cn } from '@/lib/utils';

// Workers write their tasks and reports in Markdown. This shows it formatted;
// the look is the "markdown" class in index.css. react-markdown never runs HTML
// found in the text.
export default function Markdown({ children, className, ...rest }) {
  return (
    <div {...rest} className={cn('markdown', className)}>
      <ReactMarkdown>{children || ''}</ReactMarkdown>
    </div>
  );
}
