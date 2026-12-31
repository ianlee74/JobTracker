import React from 'react';

const paths = {
  Jobs: 'M4 7h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V9q0-2 2-2M8 7V4q0-1 1-1h6q1 0 1 1v3M2 12h20M12 11v3',
  Companies: 'M2 21h20M5 21V3h14v18M9 7h1m4 0h1M9 11h1m4 0h1M9 15h1m4 0h1M11 21v-3h2v3',
  Searches: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6M10 6.5V10l2.5 1.5',
  Contacts: 'M2 21v-2q0-5 7-5t7 5v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M16 3q6 4 0 8M18 14q4 1 4 7',
  Emails: 'M2 5h20v14H2zM2 6l10 8 10-8',
  Analytics: 'M3 3v18h18M8 17v-5M13 17V7M18 17v-8',
  user: 'M3 21q0-7 9-7t9 7M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  layers: 'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  new: 'M12 2Q11 11 2 12q9 1 10 10 1-9 10-10Q13 11 12 2Z',
  Interested: 'M12 21 3 12C-3 4 7 0 12 6c5-6 15-2 9 6Z',
  Applied: 'M2 10 22 2l-8 20-3-9zM11 13 22 2',
  Interviewing: 'M3 5h18v16H3zM3 10h18M7 3v4M17 3v4',
  Offer: 'M6 3h12v6a6 6 0 0 1-12 0zM6 5H2q0 7 5 7M18 5h4q0 7-5 7M12 15v6M7 21h10',
  more: 'M4 12h.4M12 12h.4M20 12h.4',
  settings: 'M9 4l1-2h4l1 2 2 1 3 0 2 4-2 2v2l2 2-2 4h-3l-2 1-1 2h-4l-1-2-2-1H4l-2-4 2-2v-2L2 9l2-4h3zM16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  filter: 'M2 7h5m5 0h10M2 17h10m5 0h5M12 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M17 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  eye: 'M1 12Q12-4 23 12 12 28 1 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  star: 'M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',
  edit: 'M3 21l1-5L17 3q2-2 4 0t0 4L8 20zM15 5l4 4',
  tag: 'M3 13 14 2h8v8L11 21zM18 6h.4',
  note: 'M4 3h16v18H4zM8 8h8M8 12h8M8 16h4',
  link: 'M5 19 19 5M6 5h13v13',
  table: 'M2 4h20v16H2zM2 9h20M2 14h20M9 9v11',
  assistant: 'M4 4h16v12H11l-5 5v-5H4zM8 9h8M8 12h5',
  bug: 'M7 11a5 5 0 0 1 10 0v5a5 5 0 0 1-10 0zM9 6.5a3 3 0 0 1 6 0M12 11v10M7 13H2M22 13h-5M7 9 3 6M17 9l4-3M7.5 18 4 21M16.5 18l3.5 3',
  'thumb-down': 'M17 14V2M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z',
  'thumb-up': 'M7 10v12M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z',
  close: 'M5 5l14 14M19 5 5 19',
  back: 'M20 12H4m7-7-7 7 7 7',
  menu: 'M3 5h18M3 12h18M3 19h18',
  plus: 'M4 12h16M12 4v16',
  down: 'M5 9l7 7 7-7',
  copy: 'M8 8h12v12H8zM16 8V4H4v12h4',
  fullscreen: 'M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6',
  'fullscreen-exit': 'M9 3v6H3M21 9h-6V3M15 21v-6h6M3 15h6v6',
  'rail-collapse': 'M3 4h18v16H3zM9 4v16M17 9l-3 3 3 3',
  'rail-expand': 'M3 4h18v16H3zM9 4v16M14 9l3 3-3 3',
};

export default function Icon({ name, size = 20 }: any) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth={name === 'more' ? 3.5 : 1.7} strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name] || paths.layers} />
  </svg>;
}
