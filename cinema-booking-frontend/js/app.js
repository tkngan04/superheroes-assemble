/* TV5 Frontend - Cinema Ticket Booking System
 * Uses the endpoints and response shapes documented in cinema-booking-backend/docs/API_CONTRACT.md.
 */
const API_BASE = localStorage.getItem('cinebookApiBase') || 'http://localhost:3000/api';
const state = { movies: [], movie: null, showtimes: [], showtime: null, seats: [], selected: new Set(), hold: null, timer: null, currentView: 'home' };
const $ = (selector) => document.querySelector(selector);
const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function toast(message) { const el = $('#toast'); el.textContent = message; el.classList.add('show'); setTimeout(() => el.classList.remove('show'), 3600); }
async function api(path, options = {}) {
  let response;
  try { response = await fetch(`${API_BASE}${path}`, { ...options, headers: { 'Content-Type':'application/json', ...(options.headers || {}) } }); }
  catch { throw new Error(`Cannot connect to API at ${API_BASE}. Make sure the backend is running.`); }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) { const err = new Error(data?.error?.message || `Request failed (${response.status})`); err.status = response.status; err.code = data?.error?.code; err.details = data?.error?.details; throw err; }
  return data;
}
function showView(view) {
  ['home','detail','seats','confirmation','history'].forEach((name) => $(`#${name}-view`).classList.toggle('hidden', name !== view));
  state.currentView = view;
  document.querySelectorAll('.nav-link').forEach((b) => b.classList.toggle('active', b.dataset.view === (view === 'history' ? 'history' : 'home')));
  window.scrollTo({top:0,behavior:'smooth'});
}
function movieCard(movie) {
  const initials = (movie.title || 'M').split(/\s+/).slice(0,2).map(w=>w[0]).join('').toUpperCase();
  return `<article class="movie-card"><div class="poster">${escapeHtml(initials)}</div><div class="movie-info"><h3>${escapeHtml(movie.title)}</h3><p class="movie-meta">${escapeHtml(movie.genre || 'Movie')} · ${movie.durationMinutes || '—'} min</p><p class="muted">${escapeHtml(movie.description || 'Discover this movie and choose a session.')}</p><button class="primary-btn" data-movie="${movie.movieId}">View showtimes <span>→</span></button></div></article>`;
}
async function loadMovies() {
  $('#movie-grid').innerHTML = '<div class="loading">Loading movies…</div>';
  try { const data = await api('/movies'); state.movies = data.movies || []; $('#movie-grid').innerHTML = state.movies.length ? state.movies.map(movieCard).join('') : '<p class="muted">No movies are currently available.</p>'; }
  catch (err) { $('#movie-grid').innerHTML = `<div class="error">${escapeHtml(err.message)}</div>`; }
}
async function openMovie(id) {
  try { const [movieData, timesData] = await Promise.all([api(`/movies/${id}`), api(`/movies/${id}/showtimes?upcoming=true`)]); state.movie = movieData.movie; state.showtimes = timesData.showtimes || [];
    $('#movie-detail').innerHTML = `<div class="detail-banner"><p class="eyebrow">MOVIE DETAILS</p><h2>${escapeHtml(state.movie.title)}</h2><p class="muted">${escapeHtml(state.movie.genre || '')} · ${state.movie.durationMinutes || '—'} minutes</p><p>${escapeHtml(state.movie.description || '')}</p></div>`;
    $('#showtime-list').innerHTML = state.showtimes.length ? state.showtimes.map(s=>`<button class="showtime-btn" data-showtime="${s.showtimeId}"><strong>${escapeHtml(formatDate(s.startTime))}</strong><br><small>${escapeHtml(s.roomName || 'Cinema room')}</small></button>`).join('') : '<p class="muted">No upcoming showtimes for this movie.</p>';
    showView('detail');
  } catch(err) { toast(err.message); }
}
function formatDate(value) { if (!value) return 'Time TBA'; const [date,time=''] = value.split('T'); return `${date} · ${time.slice(0,5)}`; }
async function openShowtime(id) {
  try { const [timeData, seatData] = await Promise.all([api(`/showtimes/${id}`), api(`/showtimes/${id}/seats`)]); state.showtime = timeData.showtime; state.seats = seatData.seats || []; state.selected.clear(); state.hold = null;
    $('#selected-session').innerHTML = `<strong>${escapeHtml(state.showtime.movieTitle || state.movie?.title || 'Movie')}</strong> · ${escapeHtml(formatDate(state.showtime.startTime))} · ${escapeHtml(state.showtime.roomName || '')}`;
    renderSeats(); renderSummary(); showView('seats');
  } catch(err) { toast(err.message); }
}
function renderSeats() {
  const rows = [...new Set(state.seats.map(s=>s.seatRow))].sort();
  $('#seat-map').innerHTML = rows.map(row => `<div class="seat-row"><span class="row-label">${escapeHtml(row)}</span>${state.seats.filter(s=>s.seatRow===row).sort((a,b)=>a.seatNumber-b.seatNumber).map(seat=>{const selected=state.selected.has(seat.seatId);return `<button class="seat ${selected?'selected':seat.status}" title="${escapeHtml(`${row}${seat.seatNumber}: ${seat.status}`)}" data-seat="${seat.seatId}" ${seat.status!=='AVAILABLE'||state.hold?'disabled':''}>${escapeHtml(seat.seatNumber)}</button>`}).join('')}</div>`).join('') || '<p class="muted">Seat map is not available.</p>';
}
function renderSummary() {
  const chosen = state.seats.filter(s=>state.selected.has(s.seatId));
  $('#seat-summary').innerHTML = chosen.length ? `<strong>${chosen.length} seat(s)</strong><br>${chosen.map(s=>`${escapeHtml(s.seatRow)}${s.seatNumber}`).join(', ')}` : 'Choose available seats to continue.';
  $('#book-button').disabled = !state.hold;
  const holdBtn = $('#hold-button');
  if (holdBtn) holdBtn.classList.toggle('hidden', Boolean(state.hold) || chosen.length === 0);
}
function refreshSeats() { return api(`/showtimes/${state.showtime.showtimeId}/seats`).then(data=>{state.seats=data.seats||[];renderSeats();}); }
async function createHold() {
  if (!state.selected.size) return toast('Please select at least one seat.');
  try { const data = await api(`/showtimes/${state.showtime.showtimeId}/holds`, {method:'POST',body:JSON.stringify({seatIds:[...state.selected],holdSeconds:300})}); state.hold=data.hold; state.selected=new Set(state.hold.seatIds); renderSeats(); renderSummary(); startCountdown(state.hold.holdSecondsRemaining ?? 300); $('#release-button').classList.remove('hidden'); $('#book-button').disabled=false; toast('Seats held successfully. Complete your booking before time runs out.'); }
  catch(err) { if(err.status===409 || err.code==='SEAT_UNAVAILABLE') { toast('Conflict: one or more seats were just taken. Please choose again.'); state.selected.clear(); await refreshSeats(); renderSummary(); } else toast(err.message); }
}
function startCountdown(seconds) { clearInterval(state.timer); let remaining=Math.max(0,Number(seconds)||0); $('#hold-timer').classList.remove('hidden'); const tick=()=>{const m=String(Math.floor(remaining/60)).padStart(2,'0'),s=String(remaining%60).padStart(2,'0');$('#hold-timer').textContent=`Seat hold expires in ${m}:${s}`;if(remaining<=0){clearInterval(state.timer);state.hold=null;state.selected.clear();$('#release-button').classList.add('hidden');$('#book-button').disabled=true;renderSummary();toast('Your seat hold has expired. Please select seats again.');refreshSeats();renderSummary();}remaining--;};tick();state.timer=setInterval(tick,1000); }
async function releaseHold() { if(!state.hold)return;try{await api(`/holds/${encodeURIComponent(state.hold.holdToken)}`,{method:'DELETE'});}catch(e){console.warn(e);}clearInterval(state.timer);state.hold=null;state.selected.clear();$('#hold-timer').classList.add('hidden');$('#release-button').classList.add('hidden');$('#book-button').disabled=true;await refreshSeats();renderSummary();toast('Seat hold cancelled.'); }
async function confirmBooking() {
  const customerName=$('#customer-name').value.trim(); if(!customerName)return toast('Please enter your name.'); if(!state.hold)return toast('Please hold your seats first.');
  $('#book-button').disabled=true;
  try { const data=await api('/bookings',{method:'POST',body:JSON.stringify({holdToken:state.hold.holdToken,customerName,payment:{method:$('#payment-method').value,simulateDecline:false}})}); clearInterval(state.timer);state.hold=null;const b=data.booking;
    $('#confirmation-card').innerHTML=`<div class="success-icon">✓</div><p class="eyebrow">BOOKING CONFIRMED</p><h2>Enjoy the movie!</h2><p class="muted">Your booking has been created successfully.</p><div class="booking-item"><strong>${escapeHtml(b.movieTitle || state.movie?.title || 'Movie')}</strong><br>${escapeHtml(b.startTime || '')}<br>Seats: ${escapeHtml((b.seats||[]).map(s=>s.label || `${s.seatRow}${s.seatNumber}`).join(', '))}<br>Booking ID: ${escapeHtml(b.bookingId)}<br>Status: ${escapeHtml(b.status || 'CONFIRMED')}<br>Payment: ${escapeHtml(b.payment?.status || 'Completed')}</div><button class="primary-btn" id="confirmation-home">Back to movies</button>`;
    showView('confirmation'); $('#confirmation-home').addEventListener('click',()=>{showView('home');loadMovies();});
  } catch(err) { $('#book-button').disabled=false; if(err.status===409){toast('Booking conflict. Refresh the seat map and try again.');await releaseHold();}else if(err.status===410||err.code==='HOLD_NOT_FOUND'||err.code==='HOLD_EXPIRED'){toast('Your hold has expired. Please select seats again.');await releaseHold();}else toast(err.message); }
}
async function loadHistory(name) { $('#history-results').innerHTML='<p class="muted">Loading booking history…</p>';try{const data=await api(`/bookings?customerName=${encodeURIComponent(name)}&limit=50`);const list=data.bookings||[];$('#history-results').innerHTML=list.length?list.map(b=>`<article class="booking-item"><strong>${escapeHtml(b.movieTitle || 'Movie booking')}</strong><br>Customer: ${escapeHtml(b.customerName || name)}<br>Showtime: ${escapeHtml(b.startTime || '—')}<br>Seats: ${escapeHtml((b.seats||[]).map(s=>s.label || `${s.seatRow}${s.seatNumber}`).join(', '))}<br>Booking ID: ${escapeHtml(b.bookingId)} · ${escapeHtml(b.status || '')}</article>`).join(''):'<p class="muted">No bookings found for this name.</p>'; }catch(err){$('#history-results').innerHTML=`<div class="error">${escapeHtml(err.message)}</div>`;} }

document.addEventListener('click', async (event) => {
  const movieBtn=event.target.closest('[data-movie]'); if(movieBtn)return openMovie(movieBtn.dataset.movie);
  const timeBtn=event.target.closest('[data-showtime]'); if(timeBtn)return openShowtime(timeBtn.dataset.showtime);
  const seatBtn=event.target.closest('[data-seat]'); if(seatBtn){const id=Number(seatBtn.dataset.seat);if(state.selected.has(id))state.selected.delete(id);else if(state.selected.size<8)state.selected.add(id);else return toast('You can select up to 8 seats.');renderSeats();renderSummary();}
});
document.querySelectorAll('.nav-link').forEach(btn=>btn.addEventListener('click',()=>{if(btn.dataset.view==='history')showView('history');else{showView('home');loadMovies();}}));
$('#refresh-movies').addEventListener('click',loadMovies);$('#back-home').addEventListener('click',()=>showView('home'));$('#back-detail').addEventListener('click',()=>showView('detail'));
$('#seat-map').addEventListener('dblclick',()=>{});
$('#seat-map').addEventListener('click',()=>{if(!state.hold && state.selected.size) { /* user selects seats first; hold is requested explicitly below */ }});
const holdButton=document.createElement('button');holdButton.type='button';holdButton.className='primary-btn full';holdButton.id='hold-button';holdButton.textContent='Hold selected seats';holdButton.classList.add('hidden');$('#seat-summary').after(holdButton);holdButton.addEventListener('click',createHold);
$('#book-button').addEventListener('click',confirmBooking);$('#release-button').addEventListener('click',releaseHold);$('#history-form').addEventListener('submit',e=>{e.preventDefault();loadHistory($('#history-name').value.trim());});
loadMovies();
