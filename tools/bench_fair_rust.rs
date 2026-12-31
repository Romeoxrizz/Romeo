use std::io::{self, BufRead, Write};
use std::time::Instant;

fn run(name: &str, n: i32) -> i64 {
    let mut total = 0i64;
    match name {
        "sum" => for i in 0..n { total += (i % 97) as i64; },
        "fib" => { let (mut a, mut b) = (0i64, 1i64); for _ in 0..n { let next = (a + b) % 1000003; a = b; b = next; } return a; },
        "gcd" => for i in 1..=n { let (mut a, mut b) = (i, 97); while b != 0 { let next = a % b; a = b; b = next; } total += a as i64; },
        _ => return -1,
    }
    total
}

fn main() {
    for line in io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        let mut fields = line.split_whitespace();
        let (Some(name), Some(n)) = (fields.next(), fields.next()) else { continue };
        let Ok(n) = n.parse::<i32>() else { continue };
        let start = Instant::now();
        let value = run(name, n);
        let elapsed = start.elapsed().as_secs_f64() * 1000.0;
        println!("{value} {elapsed:.9}");
        let _ = io::stdout().flush();
    }
}
