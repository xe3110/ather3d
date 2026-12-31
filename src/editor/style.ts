/** @internal The project's logo (assets/logo.svg), small. */
export const LOGO = '<svg viewBox="0 0 64 64" width="20" height="20" aria-hidden="true"><path d="M32 6 55 19 32 32 9 19Z" fill="#5d90ea"/><path d="M9 19 32 32V58L9 45Z" fill="#234284"/><path d="M55 19 32 32V58L55 45Z" fill="#dfb24c"/><path d="M32 6 55 19V45L32 58 9 45V19ZM9 19 32 32 55 19M32 32V58" fill="none" stroke="#e8f0ff" stroke-opacity=".55" stroke-width="1.6"/></svg>';

/** @internal */
export const STYLE = `:host{all:initial;position:absolute;inset:0;pointer-events:none;color-scheme:dark;font:12px/1.4 system-ui,sans-serif;color:#e4e8ef;--b:#2b3341;--p:#171c25f2;--a:#5d90ea}
*{box-sizing:border-box;font:inherit;color:inherit}
.bar,.side{position:absolute;pointer-events:auto;background:var(--p);border:1px solid var(--b)}
.bar{inset:0 0 auto;display:flex;flex-wrap:wrap;gap:4px;align-items:center;padding:5px 8px;border-width:0 0 1px;min-height:40px}
.bar b{display:flex;gap:6px;align-items:center;margin-right:8px;font-weight:600}
.side{top:var(--top,41px);bottom:var(--low,0px);width:230px;overflow:auto;border-width:0}
.tree{left:0;border-right-width:1px;padding:4px 0}.props{right:0;border-left-width:1px;padding:8px;width:250px}
button,select,input{background:#222936;border:1px solid var(--b);border-radius:4px;padding:3px 7px;min-height:26px}
button{cursor:pointer}button:hover{background:#2d3646}button:disabled{opacity:.4;cursor:default}button[aria-pressed=true]{background:#2d5298;border-color:var(--a)}
:focus-visible{outline:2px solid var(--a);outline-offset:-1px}
i{width:1px;height:20px;background:var(--b);margin:0 4px}
.row{display:flex;align-items:center;gap:4px;padding:1px 6px 1px calc(6px + var(--d)*14px);cursor:default;white-space:nowrap;min-height:24px;user-select:none}
.row:hover{background:#222936}.row[aria-selected=true]{background:#2d5298}.row.into{outline:1px dashed var(--a);outline-offset:-1px}
.row span{flex:1;overflow:hidden;text-overflow:ellipsis}.row small{opacity:.6}
.row button{border:0;background:none;padding:0 3px;min-height:20px;width:20px}.row .off{opacity:.35}
h3{margin:12px 0 5px;font-weight:600;color:#a9b4c6}h3:first-child{margin-top:0}
label{display:grid;grid-template-columns:84px 1fr;gap:6px;align-items:center;margin:3px 0}
label>div{display:flex;gap:3px;min-width:0}label input{width:100%;min-width:0}
input[type=number]{appearance:textfield;padding:3px 4px}input[type=color]{padding:1px 3px}input[type=range]{padding:0}input[type=checkbox]{width:16px;min-height:16px;justify-self:start}
.strip{position:absolute;inset:auto 0 0;height:58px;pointer-events:auto;background:var(--p);border-top:1px solid var(--b);display:flex;gap:8px;align-items:center;padding:0 10px}.strip>div{position:relative;flex:1}.strip>div input{width:100%}.strip u{position:absolute;top:-7px;width:7px;height:7px;margin-left:-3px;background:#dfb24c;transform:rotate(45deg)}.strip input[type=number]{width:52px}.who{display:flex;align-items:center}.who i{width:22px;height:22px;border-radius:50%;margin-left:-5px;font:600 11px/22px system-ui;text-align:center;color:#111;border:1px solid var(--p)}.who.off::before{content:'offline';color:#e88}.bar a{color:#8bf}
.pic{width:26px;height:26px;padding:0;background-size:cover}
p{margin:8px;color:#a9b4c6}.drop{position:absolute;inset:0;border:3px dashed var(--a);background:#5d90ea22;display:none}.drop.on{display:block}
.say{position:absolute;left:50%;bottom:calc(14px + var(--low,0px));transform:translateX(-50%);background:var(--p);border:1px solid var(--b);border-radius:6px;padding:7px 12px;max-width:60%}.say:empty{display:none}
@media(max-width:760px){.side{width:44%;top:auto;bottom:var(--low,0px);height:38%;border-top-width:1px}.props{width:56%}}`;
