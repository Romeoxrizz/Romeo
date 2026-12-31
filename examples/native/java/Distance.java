import java.io.BufferedReader;
import java.io.InputStreamReader;

public class Distance {
    public static void main(String[] args) throws Exception {
        String line = new BufferedReader(new InputStreamReader(System.in)).readLine().trim();
        String[] values = line.substring(1, line.length() - 1).split(",");
        System.out.println(Math.hypot(Double.parseDouble(values[0]), Double.parseDouble(values[1])));
    }
}
