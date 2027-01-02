import React from 'react';

// What the posting says, in short: read-only.
export default function JobSummary({ job }: any) {
  const expectations = (job.expectations || '').split('\n').filter(Boolean);
  return <>
    <p>{job.summary}</p>
    {expectations.length > 0 && <>
      <b>Expectations to note</b>
      <ul>{expectations.map(text => <li key={text}>{text}</li>)}</ul>
    </>}
  </>;
}
