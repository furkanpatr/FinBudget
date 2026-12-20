'use strict';

const themeButton=document.getElementById('themeToggle');
const systemDark=matchMedia('(prefers-color-scheme: dark)');
function applyTheme(theme) {
    const chosen=['dark','light'].includes(theme)?theme:'system';
    document.documentElement.dataset.theme=chosen;
    const dark=chosen==='dark' || (chosen==='system' && systemDark.matches);
    if(themeButton) {
        themeButton.dataset.next=dark?'light':'dark';
        themeButton.title=dark?'Gündüz moduna geç':'Gece moduna geç';
        themeButton.setAttribute('aria-label',themeButton.title);
    }
}
function setTheme(theme) {
    applyTheme(theme);
    try { localStorage.setItem('finbudget.theme',theme); } catch {}
}
let savedTheme;
try { savedTheme=localStorage.getItem('finbudget.theme'); } catch {}
applyTheme(savedTheme);
if(themeButton) themeButton.onclick=()=>setTheme(themeButton.dataset.next);
systemDark.addEventListener('change',()=>applyTheme(document.documentElement.dataset.theme));
window.addEventListener('storage',event=>{
    if(event.key==='finbudget.theme') applyTheme(event.newValue);
});
