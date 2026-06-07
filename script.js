const sudokuEl = document.getElementById('sudoku');
const newBtn = document.getElementById('new');
const pauseBtn = document.getElementById('pause');
const modeToggleBtn = document.getElementById('modeToggle');
const solveBtn = document.getElementById('solve');
const clearBtn = document.getElementById('clear');
const undoBtn = document.getElementById('undo');
const diffSel = document.getElementById('difficulty');
const timerEl = document.getElementById('timer');
const livesEl = document.getElementById('lives');
const hintsEl = document.getElementById('hints');
const numpadEl = document.getElementById('numpad');
const sudokuWrapEl = document.getElementById('sudokuWrap');
const pauseScreenEl = document.getElementById('pauseScreen');
const hintTextEl = document.querySelector('.hint');

let solution = null;
let puzzle = null;
let givenMask = null;
let hintMask = null;
let selectedCell = null;
let elapsedSeconds = 0;
let lives = 3;
let hintsUsed = 0;
let timerId = null;
let gameOver = false;
let paused = false;
let noteMode = false;
let notes = null;
let historyStack = [];

function deepCopy(board){ return board.map(r=>r.slice()); }
function createEmpty(){ return Array.from({length:9}, ()=>Array(9).fill(0)); }
function createNotes(){ return Array.from({length:9}, ()=>Array.from({length:9}, ()=>new Set())); }
function cloneNotes(source){
  if(!source) return null;
  return source.map(row => row.map(noteSet => new Set(noteSet)));
}
function shuffleArray(a){ for(let i=a.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; } }

function updateUndoButton(){
  if(undoBtn) undoBtn.disabled = historyStack.length === 0;
}

function captureSnapshot(){
  return {
    puzzle: deepCopy(puzzle),
    givenMask: deepCopy(givenMask),
    hintMask: deepCopy(hintMask),
    notes: cloneNotes(notes),
    selectedCell: selectedCell ? { ...selectedCell } : null,
    elapsedSeconds,
    lives,
    hintsUsed,
    gameOver,
    paused,
    noteMode,
  };
}

function pushHistory(){
  if(!puzzle || !givenMask || !notes) return;
  historyStack.push(captureSnapshot());
  if(historyStack.length > 300) historyStack.shift();
  updateUndoButton();
}

function restoreSnapshot(snapshot){
  // Merge snapshot with current state but preserve hint-produced givens, lives and hintsUsed
  const snapPuzzle = deepCopy(snapshot.puzzle);
  const snapGiven = deepCopy(snapshot.givenMask);
  const snapHint = deepCopy(snapshot.hintMask);
  const snapNotes = cloneNotes(snapshot.notes);

  // Ensure given cells that were introduced after the snapshot (e.g. by giveHint)
  // remain set. We'll OR the given masks and keep current puzzle values for
  // cells that are currently given.
  const mergedGiven = Array.from({length:9}, (_,r)=>Array.from({length:9}, (_,c)=>{
    const currentGiven = !!(givenMask && givenMask[r] && givenMask[r][c]);
    const snapGivenVal = !!(snapGiven && snapGiven[r] && snapGiven[r][c]);
    return currentGiven || snapGivenVal;
  }));

  const mergedHint = Array.from({length:9}, (_,r)=>Array.from({length:9}, (_,c)=>{
    const currentHint = !!(hintMask && hintMask[r] && hintMask[r][c]);
    const snapHintVal = !!(snapHint && snapHint[r] && snapHint[r][c]);
    return currentHint || snapHintVal;
  }));

  // Merge puzzle: if a cell is currently given (e.g., filled by hint), keep it.
  const mergedPuzzle = Array.from({length:9}, (_,r)=>Array.from({length:9}, (_,c)=>{
    const currentGiven = !!(givenMask && givenMask[r] && givenMask[r][c]);
    if(currentGiven && puzzle && puzzle[r] && puzzle[r][c]){
      return puzzle[r][c];
    }
    return snapPuzzle[r][c];
  }));

  puzzle = mergedPuzzle;
  givenMask = mergedGiven;
  hintMask = mergedHint;
  notes = snapNotes;
  selectedCell = snapshot.selectedCell ? { ...snapshot.selectedCell } : null;
  // Do NOT restore elapsedSeconds here — undo should not revert the timer.
  // elapsedSeconds = snapshot.elapsedSeconds; // intentionally not restored
  // Preserve current lives and hintsUsed — do not restore them from snapshot
  // (user requested these should not be undone)
  // lives = snapshot.lives; // intentionally not restored
  // hintsUsed = snapshot.hintsUsed; // intentionally not restored
  gameOver = snapshot.gameOver;
  paused = snapshot.paused;
  noteMode = snapshot.noteMode;

  updateHud();
  syncBoardView();
  clearSelectionStyles();
  if(selectedCell) selectCell(selectedCell.r, selectedCell.c);

  if(gameOver || paused){
    stopTimer();
  } else {
    startTimer();
  }
  setInteractiveEnabled(!gameOver && !paused);
  setPauseView(paused);
  updateNumpadButtons();
}

function undoLastAction(){
  if(!historyStack.length) return;
  const snapshot = historyStack.pop();

  // Apply snapshot changes only to non-given cells. Do NOT revert givenMask,
  // lives, or hintsUsed (user requested these should not be undoable).
  if(snapshot && snapshot.puzzle && snapshot.notes){
    for(let r=0;r<9;r++){
      for(let c=0;c<9;c++){
        if(!givenMask[r][c]){
          puzzle[r][c] = snapshot.puzzle[r][c];
        }
        // restore notes for the cell from snapshot
        if(notes && notes[r]){
          notes[r][c] = new Set(snapshot.notes[r][c]);
        }
      }
    }
    selectedCell = snapshot.selectedCell ? { ...snapshot.selectedCell } : null;
    // Do NOT restore elapsedSeconds here — undo should not revert the timer.
    // elapsedSeconds = snapshot.elapsedSeconds; // intentionally not restored
    gameOver = snapshot.gameOver;
    paused = snapshot.paused;
    noteMode = snapshot.noteMode;
  }

  updateHud();
  syncBoardView();
  clearSelectionStyles();
  if(selectedCell) selectCell(selectedCell.r, selectedCell.c);
  updateNumpadButtons();
  updateUndoButton();
}

function isSafe(board,r,c,val){
  for(let i=0;i<9;i++){
    if(board[r][i]===val) return false;
    if(board[i][c]===val) return false;
  }
  const br = Math.floor(r/3)*3;
  const bc = Math.floor(c/3)*3;
  for(let i=0;i<3;i++) for(let j=0;j<3;j++) if(board[br+i][bc+j]===val) return false;
  return true;
}

function solveBacktrack(board){
  for(let r=0;r<9;r++){
    for(let c=0;c<9;c++){
      if(board[r][c]===0){
        const nums=[1,2,3,4,5,6,7,8,9];
        shuffleArray(nums);
        for(const n of nums){
          if(isSafe(board,r,c,n)){
            board[r][c]=n;
            if(solveBacktrack(board)) return true;
            board[r][c]=0;
          }
        }
        return false;
      }
    }
  }
  return true;
}

function generateSolution(){ const b = createEmpty(); solveBacktrack(b); return b; }

function removeNumbers(full, difficulty){
  const b = deepCopy(full);
  let removals = difficulty==='easy'?36: difficulty==='medium'?46:54;
  const cells = [];
  for(let r=0;r<9;r++) for(let c=0;c<9;c++) cells.push([r,c]);
  shuffleArray(cells);
  for(const [r,c] of cells){ if(removals<=0) break; b[r][c]=0; removals--; }
  return b;
}

function formatTime(totalSeconds){
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2,'0')}:${String(seconds).padStart(2,'0')}`;
}

function updateHud(){
  if(timerEl) timerEl.textContent = formatTime(elapsedSeconds);
  if(livesEl) livesEl.textContent = String(lives);
  if(hintsEl) hintsEl.textContent = String(hintsUsed);
  if(modeToggleBtn) modeToggleBtn.textContent = noteMode ? '切換至解題模式' : '切換至筆記模式';
}

function startTimer(){
  stopTimer();
  timerId = window.setInterval(()=>{
    if(gameOver) return;
    elapsedSeconds += 1;
    updateHud();
  }, 1000);
}

function stopTimer(){
  if(timerId !== null){
    window.clearInterval(timerId);
    timerId = null;
  }
}

function setInteractiveEnabled(enabled){
  sudokuEl.querySelectorAll('input').forEach(input => { input.disabled = !enabled; });
  if(numpadEl){
    numpadEl.querySelectorAll('button').forEach(button => { button.disabled = !enabled; });
  }
  if(modeToggleBtn) modeToggleBtn.disabled = !enabled;
}

function setPauseView(showPaused){
  if(sudokuWrapEl) sudokuWrapEl.hidden = showPaused;
  if(hintTextEl) hintTextEl.hidden = showPaused;
  if(numpadEl) numpadEl.hidden = showPaused;
  if(pauseScreenEl) pauseScreenEl.hidden = !showPaused;
  if(pauseBtn) pauseBtn.textContent = showPaused ? '開始' : '暫停';
}

function setPaused(nextPaused){
  if(gameOver || paused === nextPaused) return;
  paused = nextPaused;
  if(paused){
    stopTimer();
    setInteractiveEnabled(false);
    setPauseView(true);
  } else {
    setPauseView(false);
    setInteractiveEnabled(!gameOver);
    if(!gameOver) startTimer();
  }
}

function clearSelectionStyles(){
  for(const el of sudokuEl.children){
    el.classList.remove('selected');
    el.classList.remove('highlight');
    el.classList.remove('same-number');
  }
}

function getCellNoteSet(r, c){
  return notes && notes[r] ? notes[r][c] : null;
}

function getCellState(r, c){
  if(!puzzle || !solution) return { value: 0, isGiven: false, isCorrect: false, isWrong: false, noteSet: null };
  const value = puzzle[r][c];
  const isGiven = !!givenMask && givenMask[r][c];
  const isCorrect = !isGiven && value !== 0 && value === solution[r][c];
  const isWrong = !isGiven && value !== 0 && value !== solution[r][c];
  return { value, isGiven, isCorrect, isWrong, noteSet: getCellNoteSet(r, c) };
}

function updateCellView(r, c){
  const cellEl = sudokuEl.children[r * 9 + c];
  if(!cellEl) return;

  const state = getCellState(r, c);
  const valueEl = cellEl.querySelector('.cell-value');
  const notesEl = cellEl.querySelector('.cell-notes');
  const input = cellEl.querySelector('input');

  cellEl.classList.toggle('given', state.isGiven);
  cellEl.classList.toggle('correct', state.isCorrect);
  cellEl.classList.toggle('error', state.isWrong);
  cellEl.classList.toggle('notes-hidden', state.isWrong);
  cellEl.classList.toggle('has-notes', !!(state.noteSet && state.noteSet.size));
  cellEl.classList.toggle('hint-given', !!(hintMask && hintMask[r] && hintMask[r][c]));

  if(valueEl){
    valueEl.textContent = state.value === 0 ? '' : String(state.value);
  }

  if(notesEl && state.noteSet){
    notesEl.innerHTML = '';
    for(let i = 1; i <= 9; i += 1){
      const note = document.createElement('span');
      note.className = 'note-slot';
      note.dataset.note = String(i);
      if(state.noteSet.has(i)){
        note.textContent = String(i);
        note.classList.add('filled');
      }
      notesEl.appendChild(note);
    }
  }

  if(input){
    input.value = noteMode ? '' : (state.value === 0 ? '' : String(state.value));
  }
}

function syncBoardView(){
  if(!puzzle) return;
  for(let r = 0; r < 9; r += 1){
    for(let c = 0; c < 9; c += 1){
      updateCellView(r, c);
    }
  }
}

function highlightPeers(r,c){
  for(let row=0; row<9; row++){
    for(let col=0; col<9; col++){
      const sameRow = row === r;
      const sameCol = col === c;
      const sameBox = Math.floor(row/3) === Math.floor(r/3) && Math.floor(col/3) === Math.floor(c/3);
      if(sameRow || sameCol || sameBox){
        sudokuEl.children[row*9+col].classList.add('highlight');
      }
    }
  }
}

function highlightSameNumber(value){
  for(let row=0; row<9; row++){
    for(let col=0; col<9; col++){
      if(puzzle[row][col] === value){
        sudokuEl.children[row*9+col].classList.add('same-number');
      }
    }
  }
}

function updateNumpadButtons(){
  if(!numpadEl || !puzzle || !solution) return;

  const buttons = numpadEl.querySelectorAll('.num-btn');

  buttons.forEach(btn => {
    const num = parseInt(btn.dataset.num, 10);
    if(Number.isNaN(num)) return;

    let count = 0;

    for(let r=0;r<9;r++){
      for(let c=0;c<9;c++){
        if(puzzle[r][c] === solution[r][c] && solution[r][c] === num){
          count++;
        }
      }
    }

    btn.hidden = (count === 9);
  });
}

function selectCell(r,c){
  if(!puzzle || paused || gameOver) return;
  selectedCell = {r, c};
  clearSelectionStyles();
  const cellEl = sudokuEl.children[r * 9 + c];
  if(!cellEl) return;
  cellEl.classList.add('selected');
  const value = puzzle[r][c];
  if(value !== 0){
    highlightSameNumber(value);
  } else {
    highlightPeers(r, c);
  }
}

function clearValidationMarks(){
  for(const el of sudokuEl.children){
    el.classList.remove('error');
    el.classList.remove('correct');
  }
}

function toggleNote(r, c, value){
  if(gameOver || paused || !puzzle || !notes || givenMask[r][c] || puzzle[r][c] === solution[r][c]) return;
  const noteSet = notes[r][c];
  pushHistory();
  if(noteSet.has(value)){
    noteSet.delete(value);
  } else {
    noteSet.add(value);
  }
  updateCellView(r, c);
  selectCell(r, c);
  updateNumpadButtons();
}

function clearCellValue(r, c){
  if(gameOver || paused || !puzzle || !notes || givenMask[r][c]) return;
  if(puzzle[r][c] === 0) return;
  pushHistory();
  puzzle[r][c] = 0;
  const cellEl = sudokuEl.children[r * 9 + c];
  if(cellEl){
    cellEl.classList.remove('error', 'correct');
  }
  updateCellView(r, c);
  selectCell(r, c);
  updateNumpadButtons();
}

function clearCellNotes(r, c){
  if(!notes || !notes[r] || givenMask[r][c]) return;
  if(notes[r][c].size === 0) return;
  pushHistory();
  notes[r][c].clear();
  updateCellView(r, c);
  selectCell(r, c);
}

function isSafeWithBoard(board,r,c,val){
  for(let i=0;i<9;i++){
    if(i!==c && board[r][i]===val) return false;
    if(i!==r && board[i][c]===val) return false;
  }
  const br = Math.floor(r/3)*3;
  const bc = Math.floor(c/3)*3;
  for(let i=0;i<3;i++) for(let j=0;j<3;j++){
    const rr = br + i;
    const cc = bc + j;
    if(!(rr===r && cc===c) && board[rr][cc]===val) return false;
  }
  return true;
}

function isPuzzleSolved(){
  for(let r=0;r<9;r++){
    for(let c=0;c<9;c++){
      if(puzzle[r][c] !== solution[r][c]) return false;
    }
  }
  return true;
}

function endGame(message){
  gameOver = true;
  paused = false;
  stopTimer();
  setInteractiveEnabled(false);
  setPauseView(false);
  updateHud();
  alert(message);
}

function finishGame(){
  gameOver = true;
  paused = false;
  stopTimer();
  setInteractiveEnabled(false);
  setPauseView(false);
  clearSelectionStyles();
  for(const el of sudokuEl.children) el.classList.add('correct');
  updateHud();
  alert('完成且正確！');
}

function commitCellValue(r,c,value,input){
  if(gameOver || paused || !puzzle || givenMask[r][c]) return;
  const cellEl = input.parentElement;

  if(!value){
    clearCellValue(r, c);
    return;
  }

  pushHistory();
  puzzle[r][c] = value;

  if(value === solution[r][c]){
    if(notes && notes[r]){
      notes[r][c].clear();
    }
    cellEl.classList.remove('error');
    cellEl.classList.add('correct');
    updateCellView(r, c);
    selectCell(r, c);
    updateNumpadButtons();
    if(isPuzzleSolved()) finishGame();
    return;
  }

  cellEl.classList.add('error');
  lives = Math.max(0, lives - 1);
  updateCellView(r, c);
  updateHud();
  selectCell(r, c);
  updateNumpadButtons();
  if(lives === 0){
    endGame('生命耗盡，遊戲結束');
  }
}

function onInput(r,c,e){
  if(gameOver || paused) return;
  const input = e.target;
  const cleaned = input.value.replace(/[^1-9]/g,'').slice(0,1);
  if(input.value !== cleaned) input.value = cleaned;
  const value = cleaned ? parseInt(cleaned, 10) : 0;
  if(noteMode){
    if(value){
      toggleNote(r, c, value);
    } else if(puzzle[r][c] !== solution[r][c]){
      clearCellNotes(r, c);
    }
    input.value = '';
    return;
  }
  commitCellValue(r, c, value, input);
}

function onKeyDown(r,c,e){
  if(gameOver || paused) return;
  if(noteMode){
    if(e.key === 'Backspace' || e.key === 'Delete'){
      if(puzzle[r][c] !== 0 && puzzle[r][c] !== solution[r][c]){
        clearCellValue(r, c);
      } else {
        clearCellNotes(r, c);
      }
    }
    return;
  }
  if(e.key === 'Backspace' || e.key === 'Delete'){
    const input = e.target;
    input.value = '';
    clearCellValue(r, c);
  }
}

function renderGrid(){
  sudokuEl.innerHTML = '';
  for(let r=0;r<9;r++){
    for(let c=0;c<9;c++){
      const cell = document.createElement('div');
      cell.className = 'cell';
      cell.dataset.r = r;
      cell.dataset.c = c;
      cell.addEventListener('click', ()=>selectCell(r, c));

      const notesLayer = document.createElement('div');
      notesLayer.className = 'cell-notes';
      for(let i = 1; i <= 9; i += 1){
        const note = document.createElement('span');
        note.className = 'note-slot';
        notesLayer.appendChild(note);
      }

      const valueLayer = document.createElement('div');
      valueLayer.className = 'cell-value';

      const val = puzzle[r][c];
      if(givenMask[r][c]){
        cell.classList.add('given');
        valueLayer.textContent = String(val);
      } else {
        const input = document.createElement('input');
        input.className = 'cell-input';
        input.inputMode = 'numeric';
        input.maxLength = 1;
        input.value = val === 0 ? '' : val;
        input.addEventListener('input', (e)=>onInput(r, c, e));
        input.addEventListener('focus', ()=>selectCell(r, c));
        input.addEventListener('keydown', (e)=>onKeyDown(r, c, e));
        cell.appendChild(input);
      }

      cell.appendChild(notesLayer);
      cell.appendChild(valueLayer);

      sudokuEl.appendChild(cell);
      updateCellView(r, c);
    }
  }

  setInteractiveEnabled(!gameOver);
  updateNumpadButtons();
}

function newPuzzle(difficulty){
  stopTimer();
  solution = generateSolution();
  puzzle = removeNumbers(solution, difficulty);
  givenMask = puzzle.map(row => row.map(value => value !== 0));
  hintMask = Array.from({length:9}, ()=>Array(9).fill(false));
  notes = createNotes();
  selectedCell = null;
  elapsedSeconds = 0;
  lives = 3;
  hintsUsed = 0;
  gameOver = false;
  paused = false;
  noteMode = false;
  historyStack = [];
  renderGrid();
  clearValidationMarks();
  clearSelectionStyles();
  setPauseView(false);
  updateHud();
  updateUndoButton();
  startTimer();
  updateNumpadButtons();
}

function giveHint(){
  if(gameOver || paused || !puzzle || !solution) return;

  const candidates = [];
  for(let r=0;r<9;r++){
    for(let c=0;c<9;c++){
      if(!givenMask[r][c] && puzzle[r][c] !== solution[r][c]){
        candidates.push([r, c]);
      }
    }
  }

  if(candidates.length === 0) return;

  const [r, c] = candidates[Math.floor(Math.random() * candidates.length)];
  givenMask[r][c] = true;
  if(!hintMask) hintMask = createEmpty().map(row => row.map(() => false));
  hintMask[r][c] = true;
  puzzle[r][c] = solution[r][c];
  if(notes && notes[r]){
    notes[r][c].clear();
  }
  const cellEl = sudokuEl.children[r * 9 + c];
  if(cellEl){
    cellEl.classList.add('given');
    cellEl.classList.remove('error');
    cellEl.classList.add('correct');
  }

  hintsUsed += 1;
  if(selectedCell && selectedCell.r === r && selectedCell.c === c){
    selectCell(r, c);
  }
  clearValidationMarks();
  updateCellView(r, c);
  if(cellEl) cellEl.classList.add('correct');
  updateHud();
  updateNumpadButtons();

  if(isPuzzleSolved()) finishGame();
}

newBtn.addEventListener('click', ()=>{ newPuzzle(diffSel.value); });
pauseBtn.addEventListener('click', ()=>{ setPaused(!paused); });
if(modeToggleBtn){
  modeToggleBtn.addEventListener('click', ()=>{
    if(gameOver || paused) return;
    noteMode = !noteMode;
    updateHud();
    syncBoardView();
    if(selectedCell){
      selectCell(selectedCell.r, selectedCell.c);
    }
  });
}
solveBtn.addEventListener('click', ()=>{ giveHint(); });
if(undoBtn){
  undoBtn.addEventListener('click', ()=>{ undoLastAction(); });
}
clearBtn.addEventListener('click', ()=>{
  if(gameOver || paused || !puzzle || !givenMask || !selectedCell) return;
  const {r, c} = selectedCell;
  if(givenMask[r][c]) return;
  if(noteMode){
    clearCellNotes(r, c);
    return;
  }
  if(puzzle[r][c] === solution[r][c]) return;
  clearCellValue(r, c);
});

if(numpadEl){
  numpadEl.addEventListener('click', (ev)=>{
    const btn = ev.target.closest('.num-btn');
    if(!btn || gameOver || paused) return;
    const num = parseInt(btn.dataset.num, 10);

    let target = selectedCell;
    if(!target){
      for(let r=0;r<9 && !target;r++){
        for(let c=0;c<9;c++){
          if(!givenMask[r][c] && puzzle[r][c] === 0){
            target = {r, c};
            break;
          }
        }
      }
    }

    if(!target) return;
    const cellEl = sudokuEl.children[target.r * 9 + target.c];
    const input = cellEl && cellEl.querySelector('input');
    if(noteMode){
      toggleNote(target.r, target.c, num);
      return;
    }
    if(!input) return;
    input.value = String(num);
    commitCellValue(target.r, target.c, num, input);
  });
}

newPuzzle('medium');
