// letterlift's engine for JavaScript: upstream's Game behind a small C ABI.
//
// Games live here, by id. Strings go in through a buffer from ll_alloc and come
// out through one output buffer (ll_out_ptr), whose length each call returns.
// See worker/public/engine.js for the JavaScript side.

use std::sync::{Mutex, OnceLock};

use letterlift::ladder::{Difficulty, Game, Puzzle, Status, StepError};
use letterlift::words::Dictionary;

const DIFFICULTIES: [Difficulty; 3] = [Difficulty::Easy, Difficulty::Medium, Difficulty::Hard];

fn dict(length: usize) -> Option<&'static Dictionary> {
    static FOUR: OnceLock<Dictionary> = OnceLock::new();
    static FIVE: OnceLock<Dictionary> = OnceLock::new();
    let cell = match length {
        4 => &FOUR,
        5 => &FIVE,
        _ => return None,
    };
    Some(cell.get_or_init(|| Dictionary::new(length).expect("length checked")))
}

static GAMES: Mutex<Vec<Option<Game<'static>>>> = Mutex::new(Vec::new());
static OUT: Mutex<Vec<u8>> = Mutex::new(Vec::new());

fn store(game: Game<'static>) -> i32 {
    let mut games = GAMES.lock().unwrap();
    let id = match games.iter().position(Option::is_none) {
        Some(i) => {
            games[i] = Some(game);
            i
        }
        None => {
            games.push(Some(game));
            games.len() - 1
        }
    };
    id as i32
}

fn with_game<T>(id: i32, f: impl FnOnce(&mut Game<'static>) -> T) -> Option<T> {
    let mut games = GAMES.lock().unwrap();
    games.get_mut(usize::try_from(id).ok()?)?.as_mut().map(f)
}

fn output(text: &str) -> i32 {
    let mut out = OUT.lock().unwrap();
    out.clear();
    out.extend_from_slice(text.as_bytes());
    out.len() as i32
}

/// # Safety
/// ptr/len must come from ll_alloc (or be 0/0).
unsafe fn input(ptr: *const u8, len: usize) -> String {
    if ptr.is_null() || len == 0 {
        return String::new();
    }
    String::from_utf8_lossy(std::slice::from_raw_parts(ptr, len)).to_lowercase()
}

#[no_mangle]
pub extern "C" fn ll_alloc(len: usize) -> *mut u8 {
    let mut buf = vec![0u8; len.max(1)].into_boxed_slice();
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// # Safety
/// ptr/len must come from one ll_alloc call.
#[no_mangle]
pub unsafe extern "C" fn ll_dealloc(ptr: *mut u8, len: usize) {
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(
        ptr,
        len.max(1),
    )));
}

#[no_mangle]
pub extern "C" fn ll_out_ptr() -> *const u8 {
    OUT.lock().unwrap().as_ptr()
}

#[no_mangle]
pub extern "C" fn ll_out_len() -> i32 {
    OUT.lock().unwrap().len() as i32
}

/// A generated puzzle (upstream's Puzzle::generate): length 4 or 5, difficulty
/// 0 easy, 1 medium, 2 hard. Returns a game id, or -1.
#[no_mangle]
pub extern "C" fn ll_new(length: u32, difficulty: u32, seed_hi: u32, seed_lo: u32) -> i32 {
    let (Some(dict), Some(&difficulty)) =
        (dict(length as usize), DIFFICULTIES.get(difficulty as usize))
    else {
        return -1;
    };
    let seed = (seed_hi as u64) << 32 | seed_lo as u64;
    store(Game::new(dict, Puzzle::generate(dict, difficulty, seed)))
}

/// A puzzle between two words ("from to"). Returns a game id, or -1 with the
/// reason in the output buffer.
///
/// # Safety
/// ptr/len as for ll_alloc.
#[no_mangle]
pub unsafe extern "C" fn ll_new_custom(ptr: *const u8, len: usize) -> i32 {
    let text = input(ptr, len);
    let words: Vec<&str> = text.split_whitespace().collect();
    let [from, to] = words[..] else {
        output("Give two words");
        return -1;
    };
    if from.len() != to.len() {
        output("Both words must be the same length");
        return -1;
    }
    let Some(dict) = dict(from.len()) else {
        output("Words must be 4 or 5 letters long");
        return -1;
    };
    match Puzzle::custom(dict, from, to) {
        Ok(puzzle) => store(Game::new(dict, puzzle)),
        Err(e) => {
            output(&e);
            -1
        }
    }
}

#[no_mangle]
pub extern "C" fn ll_free_game(id: i32) {
    let mut games = GAMES.lock().unwrap();
    if let Some(slot) = usize::try_from(id).ok().and_then(|i| games.get_mut(i)) {
        *slot = None;
    }
}

/// 0 playing, 1 solved, 2 revealed; errors: -1 wrong length, -2 not a word,
/// -3 not one letter, -4 already used, -9 no such game.
///
/// # Safety
/// ptr/len as for ll_alloc.
#[no_mangle]
pub unsafe extern "C" fn ll_step(id: i32, ptr: *const u8, len: usize) -> i32 {
    let word = input(ptr, len);
    with_game(id, |game| match game.try_step(&word) {
        Ok(status) => status_code(status),
        Err(StepError::WrongLength) => -1,
        Err(StepError::NotAWord) => -2,
        Err(StepError::NotOneLetter) => -3,
        Err(StepError::AlreadyUsed) => -4,
    })
    .unwrap_or(-9)
}

fn status_code(status: Status) -> i32 {
    match status {
        Status::Playing => 0,
        Status::Solved => 1,
        Status::Revealed => 2,
    }
}

/// 1 if a step was taken back
#[no_mangle]
pub extern "C" fn ll_undo(id: i32) -> i32 {
    with_game(id, |game| game.undo() as i32).unwrap_or(0)
}

/// The hint word's length in the output buffer, 0 if there's none
#[no_mangle]
pub extern "C" fn ll_hint(id: i32) -> i32 {
    match with_game(id, |game| game.hint()).flatten() {
        Some(word) => output(word),
        None => 0,
    }
}

#[no_mangle]
pub extern "C" fn ll_reveal(id: i32) {
    with_game(id, |game| game.reveal());
}

/// The game as JSON in the output buffer (-1 if there's no such game):
/// {"length","start","goal","par","steps":[…],"status","hints","movesLeft","route":[…]}
/// route (a shortest ladder) only once the game is over.
#[no_mangle]
pub extern "C" fn ll_state(id: i32) -> i32 {
    match with_game(id, |game| state_json(game)) {
        Some(json) => output(&json),
        None => -1,
    }
}

fn words_json(words: &[&str]) -> String {
    let quoted: Vec<String> = words.iter().map(|w| format!("\"{w}\"")).collect();
    format!("[{}]", quoted.join(","))
}

pub fn state_json(game: &Game) -> String {
    let steps = game.steps();
    let route = match game.status() {
        Status::Playing => "null".to_string(),
        _ => words_json(&game.shortest_route()),
    };
    format!(
        "{{\"length\":{},\"start\":\"{}\",\"goal\":\"{}\",\"par\":{},\"steps\":{},\"status\":{},\"hints\":{},\"movesLeft\":{},\"route\":{}}}",
        game.dict().length(),
        steps[0],
        game.goal(),
        game.puzzle().par,
        words_json(&steps),
        status_code(game.status()),
        game.hints(),
        game.moves_left().map_or("null".to_string(), |n| n.to_string()),
        route
    )
}

/// 1 if the word is in the word list for its length
///
/// # Safety
/// ptr/len as for ll_alloc.
#[no_mangle]
pub unsafe extern "C" fn ll_is_word(ptr: *const u8, len: usize) -> i32 {
    let word = input(ptr, len);
    dict(word.len()).is_some_and(|d| d.is_word(&word)) as i32
}

#[cfg(test)]
mod tests {
    use super::*;

    fn step(id: i32, word: &str) -> i32 {
        unsafe { ll_step(id, word.as_ptr(), word.len()) }
    }

    #[test]
    fn plays_cold_to_warm() {
        let text = "cold WARM";
        let id = unsafe { ll_new_custom(text.as_ptr(), text.len()) };
        assert!(id >= 0);
        assert_eq!(step(id, "card"), -3);
        assert_eq!(step(id, "colx"), -2);
        for w in ["cord", "word", "ward"] {
            assert_eq!(step(id, w), 0);
        }
        assert_eq!(step(id, "warm"), 1);
        let state = with_game(id, |g| state_json(g)).unwrap();
        assert!(state.contains("\"steps\":[\"cold\",\"cord\",\"word\",\"ward\",\"warm\"]"));
        assert!(state.contains("\"par\":4"));
        ll_free_game(id);
        assert_eq!(step(id, "cord"), -9);
    }

    #[test]
    fn generated_matches_upstream() {
        let id = ll_new(4, 1, 0, 993001);
        let dict = dict(4).unwrap();
        let p = Puzzle::generate(dict, Difficulty::Medium, 993001);
        let state = with_game(id, |g| state_json(g)).unwrap();
        assert!(state.contains(&format!("\"goal\":\"{}\"", dict.word(p.goal))));
        ll_free_game(id);
    }
}
