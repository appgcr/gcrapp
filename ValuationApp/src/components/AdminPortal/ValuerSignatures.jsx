import React, { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, ChevronLeft } from 'lucide-react';
import { API_BASE_URL } from '../../config/api';
import SignatureSettings from '../Shared/SignatureSettings';
import { Row } from '../Shared/IosSettings';

/** Settings → Valuers (Super Admin): each valuer's signature. When the engineer picks a valuer at Submit,
 *  his saved signature is printed on the approved report; with none saved, the approving admin's is used. */
export default function ValuerSignatures() {
  const [list, setList] = useState([]);
  const [open, setOpen] = useState(null);
  const load = useCallback(() => {
    fetch(`${API_BASE_URL}/api/valuers`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null))
      .then((d) => setList((d && d.valuers) || [])).catch(() => setList([]));
  }, []);
  useEffect(() => { load(); }, [load]);

  if (open) {
    const v = list.find((x) => x.id === open) || { name: open };
    return (
      <div>
        <button type="button" className="ios-back" onClick={() => { setOpen(null); load(); }}>
          <ChevronLeft size={22} strokeWidth={2.4} /> Valuers
        </button>
        <div className="ios-section">{v.name} — signature</div>
        <SignatureSettings valuerId={open} onSaved={load} />
      </div>
    );
  }
  return (
    <>
      <div className="ios-group">
        {list.map((v) => (
          <Row key={v.id} icon={BadgeCheck} color={v.hasSignature ? 'green' : 'gray'} label={v.name}
            value={v.hasSignature ? 'Signed' : 'No signature'} onClick={() => setOpen(v.id)} />
        ))}
      </div>
      <p className="ios-footnote">The engineer chooses the valuer at Submit. His letterhead and name go on the bank report, and his signature here is printed when the report is approved. With no signature saved, the approving admin’s own signature is used.</p>
    </>
  );
}
