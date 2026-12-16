import {useEffect, useState} from 'react';

export default function useMaterialOptions(api, context, projects, projectName, userId) {
  const [loaded, setLoaded] = useState(null);
  const company = context?.mode === 'company' && Number(context.selectedCompanyId);
  const matches = (projects || []).filter(p => p.name === projectName
    && Number(p.companyId ?? p.company_id ?? company) === company);
  const project = matches.length === 1 && Number(matches[0].id);
  const scope = company && project ? [company,project,userId].join('/') : '';
  useEffect(() => {
    if (!scope) return;
    let active = true;
    setLoaded(null);
    const path = '/supply-requests/material-options?companyId=' + company + '&projectId=' + project + '&withPlan=1';
    async function load() {
      try {
        const response = await fetch((api || '') + path);
        const rows = response.ok ? await response.json() : null;
        if (!Array.isArray(rows)) throw Error();
        if (active) setLoaded({scope, rows});
      } catch {
        if (active) setLoaded({scope, rows: [], error:true});
      }
    }
    load();
    return () => { active = false; };
  }, [api, scope, project, company]);
  return loaded?.scope === scope ? loaded : {rows:[]};
}
