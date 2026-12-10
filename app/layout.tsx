import type { Metadata } from 'next';
import localFont from 'next/font/local';
import './globals.css';

const brodine = localFont({
  variable: '--font-brodine',
  display: 'swap',
  src: [
    { path: './fonts/brodine-regular.woff2', weight: '400', style: 'normal' },
    { path: './fonts/brodine-italic.woff2', weight: '400', style: 'italic' },
  ],
});

export const metadata: Metadata = {
  title: 'StudyPilot',
  description: 'Turn your notes into a guided study path with flashcards, quizzes, mind maps and games.',
};

// Pick the saved theme, or the system one, before the first paint so the page
// never flashes the wrong colours. Storage can throw in private windows.
const themeScript = `(function(){try{var t=localStorage.getItem('sp-theme');var d=t?t==='dark':window.matchMedia('(prefers-color-scheme: dark)').matches;if(d)document.documentElement.classList.add('dark');}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className={`${brodine.variable} antialiased`}>{children}</body>
    </html>
  );
}
