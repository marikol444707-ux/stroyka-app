import React from 'react';

export default function HeaderUnreadBadge({count}) {
  if (!(count > 0)) return null;
  return (
    <span aria-hidden="true" style={{
      position:'absolute', top:'-4px', right:'-3px', backgroundColor:'#a92337', color:'#fff',
      borderRadius:'12px', padding:'1px 5px', fontSize:'11px', fontWeight:700, lineHeight:1.25,
      minWidth:'16px', boxSizing:'border-box', textAlign:'center', pointerEvents:'none',
    }}>
      {count > 99 ? '99+' : count}
    </span>
  );
}
