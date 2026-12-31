use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).expect("read input");
    let values: Vec<f64> = input.trim().trim_matches(['[', ']'])
        .split(',').map(|s| s.trim().parse().expect("number")).collect();
    println!("{}", values[0].hypot(values[1]));
}
