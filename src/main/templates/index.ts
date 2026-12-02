import type { TemplateInfo } from '../../shared/api';
import classic from './classic.tex?raw';
import modern from './modern.tex?raw';
import compact from './compact.tex?raw';
import coverLetter from './cover-letter.tex?raw';

export const TEMPLATES: (TemplateInfo & { body: string })[] = [
  {
    id: 'classic',
    name: 'Classic',
    description: 'Single column with a centered header and ruled section headings.',
    defaultFileName: 'resume.tex',
    body: classic,
  },
  {
    id: 'modern',
    name: 'Modern',
    description: 'Left-aligned name, one accent color, and two-column contact details.',
    defaultFileName: 'resume.tex',
    body: modern,
  },
  {
    id: 'compact',
    name: 'Compact',
    description: 'Dense layout with small margins for long work histories.',
    defaultFileName: 'resume.tex',
    body: compact,
  },
  {
    id: 'cover-letter',
    name: 'Cover letter',
    description: 'Standard letter that matches the Classic header.',
    defaultFileName: 'cover-letter.tex',
    body: coverLetter,
  },
];

export function listTemplates(): TemplateInfo[] {
  return TEMPLATES.map(({ body: _body, ...info }) => info);
}

export function templateBody(id: string): string {
  const t = TEMPLATES.find((x) => x.id === id);
  if (!t) throw new Error(`Unknown template: ${id}`);
  return t.body;
}
