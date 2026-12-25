// Keep failures next to the submitted values until the user retries.
export function formError(form,error) {
  let box=form.querySelector('[data-form-error]');
  if(!box){box=document.createElement('p');box.dataset.formError='';box.className='form-error';box.setAttribute('role','alert');form.prepend(box);}
  box.textContent=error.message||String(error);
}
export function beginForm(form) {
  if(form.dataset.pending==='true')return false;
  form.dataset.pending='true';form.setAttribute('aria-busy','true');
  form.querySelector('[data-form-error]')?.remove();return true;
}
export function endForm(form){delete form.dataset.pending;form.removeAttribute('aria-busy');}
