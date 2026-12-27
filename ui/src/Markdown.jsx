import React from 'react';
import Box from '@mui/material/Box';
import ReactMarkdown from 'react-markdown';

// Workers write their tasks and reports in Markdown. This shows it formatted,
// styled to match the theme. react-markdown never runs HTML found in the text.
export default function Markdown({ children, sx, ...rest }) {
  return (
    <Box {...rest} sx={{
      typography: 'body2', overflowWrap: 'anywhere',
      '& > :first-of-type': { mt: 0 }, '& > :last-child': { mb: 0 },
      '& p, & ul, & ol, & pre, & table': { my: 1 },
      '& ul, & ol': { pl: 3 },
      '& li': { my: 0.25 },
      '& h1, & h2, & h3, & h4': { typography: 'subtitle2', mt: 1.5, mb: 0.5 },
      '& code': { fontFamily: 'ui-monospace, Consolas, monospace', fontSize: '0.85em',
                  bgcolor: 'action.hover', px: 0.5, borderRadius: 0.5 },
      '& pre': { bgcolor: 'action.hover', p: 1.5, borderRadius: 1, overflow: 'auto' },
      '& pre code': { bgcolor: 'transparent', p: 0 },
      '& a': { color: 'primary.main' },
      '& table': { borderCollapse: 'collapse' },
      '& th, & td': { border: 1, borderColor: 'divider', px: 1, py: 0.5, textAlign: 'left' },
      ...sx,
    }}>
      <ReactMarkdown>{children || ''}</ReactMarkdown>
    </Box>
  );
}
