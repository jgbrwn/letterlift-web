// Prints puzzles straight from upstream (natively), for the parity test that
// checks the WebAssembly build gives the same ones: one line per puzzle,
// "length difficulty seed start goal par route…".
use letterlift::ladder::{Difficulty, Game, Puzzle};
use letterlift::words::Dictionary;

fn main() {
    let seeds: Vec<u64> = std::env::args()
        .skip(1)
        .filter_map(|s| s.parse().ok())
        .collect();
    for length in [4, 5] {
        let dict = Dictionary::new(length).unwrap();
        for (d, difficulty) in [Difficulty::Easy, Difficulty::Medium, Difficulty::Hard]
            .into_iter()
            .enumerate()
        {
            for &seed in &seeds {
                let p = Puzzle::generate(&dict, difficulty, seed);
                let route = Game::new(&dict, p).shortest_route().join(" ");
                println!(
                    "{length} {d} {seed} {} {} {} {route}",
                    dict.word(p.start),
                    dict.word(p.goal),
                    p.par
                );
            }
        }
    }
}
