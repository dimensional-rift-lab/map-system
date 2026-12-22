const WAIT = 4000; // ms

/** A press that destroys something asks for a second press, and calms down again if none comes. */
export function askTwice(button, question, act) {
  const label = button.innerHTML;
  let timer = null;
  const calm = () => { clearTimeout(timer); timer = null; button.innerHTML = label; };
  button.onclick = () => {
    if (timer) { calm(); act(); return; }
    button.textContent = question;
    timer = setTimeout(calm, WAIT);
  };
}
