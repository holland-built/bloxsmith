<<<<<<< HEAD:go/web/assets/prefill-BOT6tSeG.js
<<<<<<< HEAD:go/web/assets/prefill-DQv-jWWX.js
<<<<<<<< HEAD:go/web/assets/prefill-DQv-jWWX.js
import{Lr as e}from"./index-DEZMGVpV.js";function t({space:t,subnet:n,network:r}={}){let i=!t&&!!(n||r),a=i?`/api/item/network?${n?`id=${encodeURIComponent(n)}`:`q=${encodeURIComponent(r)}`}`:null,o=e(a),s=o.data?.availability===`ok`&&Array.isArray(o.data.rows)?o.data.rows:[],c=s.length===1?s[0]:null,l=o.data?.availability===`error`&&(o.data.reason||`Infoblox did not answer.`);return{space:t||c?.space||``,subnet:n||c?.id||``,pending:i&&!o.error&&!o.data,error:i&&(o.error||l)||null,retry:o.refetch,many:s.length>1}}export{t};
========
import{Lr as e}from"./index-BaSRWunC.js";function t({space:t,subnet:n,network:r}={}){let i=!t&&!!(n||r),a=i?`/api/item/network?${n?`id=${encodeURIComponent(n)}`:`q=${encodeURIComponent(r)}`}`:null,o=e(a),s=o.data?.availability===`ok`&&Array.isArray(o.data.rows)?o.data.rows:[],c=s.length===1?s[0]:null,l=o.data?.availability===`error`&&(o.data.reason||`Infoblox did not answer.`);return{space:t||c?.space||``,subnet:n||c?.id||``,pending:i&&!o.error&&!o.data,error:i&&(o.error||l)||null,retry:o.refetch,many:s.length>1}}export{t};
>>>>>>>> ux-r5b:go/web/assets/prefill-Bpe2cpxx.js
=======
import{Lr as e}from"./index-BFxpHugk.js";function t({space:t,subnet:n,network:r}={}){let i=!t&&!!(n||r),a=i?`/api/item/network?${n?`id=${encodeURIComponent(n)}`:`q=${encodeURIComponent(r)}`}`:null,o=e(a),s=o.data?.availability===`ok`&&Array.isArray(o.data.rows)?o.data.rows:[],c=s.length===1?s[0]:null,l=o.data?.availability===`error`&&(o.data.reason||`Infoblox did not answer.`);return{space:t||c?.space||``,subnet:n||c?.id||``,pending:i&&!o.error&&!o.data,error:i&&(o.error||l)||null,retry:o.refetch,many:s.length>1}}export{t};
>>>>>>> ux-r5:go/web/assets/prefill-BOT6tSeG.js
=======
import{Lr as e}from"./index-C9U5SaQk.js";function t({space:t,subnet:n,network:r}={}){let i=!t&&!!(n||r),a=i?`/api/item/network?${n?`id=${encodeURIComponent(n)}`:`q=${encodeURIComponent(r)}`}`:null,o=e(a),s=o.data?.availability===`ok`&&Array.isArray(o.data.rows)?o.data.rows:[],c=s.length===1?s[0]:null,l=o.data?.availability===`error`&&(o.data.reason||`Infoblox did not answer.`);return{space:t||c?.space||``,subnet:n||c?.id||``,pending:i&&!o.error&&!o.data,error:i&&(o.error||l)||null,retry:o.refetch,many:s.length>1}}export{t};
>>>>>>> ux-r5:go/web/assets/prefill-lCo_sIBh.js
