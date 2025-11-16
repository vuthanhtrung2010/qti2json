import { execSync } from 'child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'fs';
import { parse } from 'csv-parse/sync';
import * as path from 'path';

// Check if Python is installed
function checkPython(): boolean {
  try {
    execSync('python3 --version', { stdio: 'ignore' });
    return true;
  } catch {
    try {
      execSync('python --version', { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  }
}

// Check if qti2txt package is installed
function checkQti2txt(): boolean {
  try {
    execSync('qti2txt --help', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// Get Python command
function getPythonCommand(): string {
  try {
    execSync('python3 --version', { stdio: 'ignore' });
    return 'python3';
  } catch {
    return 'python';
  }
}

interface CSVRow {
  correct_answers: string;
  feedback_general: string;
  points_possible: string;
  question_text: string;
  question_type: string;
  quiz_name: string;
}

type QuestionType =
  | 'text_only'
  | 'single_choice'
  | 'multiple_choice'
  | 'true_false'
  | 'short_answer'
  | 'fill_blank'
  | 'matching'
  | 'numeric';

type SupportedExtension = 'jpg' | 'jpeg' | 'png' | 'gif' | 'mp4' | 'mp3' | 'wav' | 'pdf';
type MediaUrl = `${string}.${SupportedExtension}` | `https://${string}` | `http://${string}`;

interface SingleChoiceConfig {
  options: {
    text: string;
    isCorrect: boolean;
    feedback?: string;
  }[];
}

interface MultipleChoiceConfig {
  options: {
    text: string;
    isCorrect: boolean;
    partialCredit?: number;
  }[];
}

interface TrueFalseConfig {
  options: {
    text: string;
    isCorrect: boolean;
    feedback?: string;
  }[];
}

interface ShortAnswerConfig {
  answers: string[];
  caseSensitive: boolean;
  isRegex: boolean;
}

interface FillBlankConfig {
  blanks: {
    index: number;
    answers: string[];
    caseSensitive: boolean;
    isRegex: boolean;
  }[];
}

interface MatchingConfig {
  items: {
    text: string;
    correctAnswer: string;
    explanation?: string | null;
  }[];
  choices: {
    id: string;
    text: string;
  }[];
}

interface NumericConfig {
  answer: number;
  tolerance: number;
  unit: string | null;
}

interface BaseQuestion {
  questionType: QuestionType;
  questionText: string;
  explanation?: string;
  points?: number;
  orderIndex: number;
  config?:
    | SingleChoiceConfig
    | MultipleChoiceConfig
    | TrueFalseConfig
    | ShortAnswerConfig
    | FillBlankConfig
    | MatchingConfig
    | NumericConfig;
  media?: MediaUrl[];
}

interface OutputJSON {
  questions: BaseQuestion[];
}

// Parse correct answers from CSV format
function parseCorrectAnswers(correctAnswersStr: string): string[] {
  try {
    // The CSV contains Python-style list strings like "['answer1', 'answer2']"
    // First try to parse directly as JSON array
    const parsed = JSON.parse(correctAnswersStr);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    try {
      // If that fails, try to handle Python-style strings with single quotes
      // Replace single quotes with double quotes for JSON parsing
      const jsonStr = correctAnswersStr
        .trim()
        .replace(/'/g, '"');
      const parsed = JSON.parse(jsonStr);
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      // If all parsing fails, return as single answer
      return [correctAnswersStr];
    }
  }
}

// Detect if question text contains blanks
function hasBlanks(text: string): boolean {
  return text.includes('______');
}

// Convert underscores to numbered blanks
function convertToBlanks(text: string): string {
  let blankIndex = 1;
  return text.replace(/______/g, () => `____(${blankIndex++})____`);
}

// Convert CSV to JSON
function convertCSVToJSON(csvContent: string): OutputJSON {
  const records: CSVRow[] = parse(csvContent, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  });

  const questions: BaseQuestion[] = records.map((row, index) => {
    const questionText = row.question_text;
    const points = parseFloat(row.points_possible) || 1;
    const explanation = row.feedback_general || undefined;
    const questionType = row.question_type;

    // Check if it's a fill-in-the-blank question
    if (hasBlanks(questionText)) {
      const convertedText = convertToBlanks(questionText);
      const correctAnswers = parseCorrectAnswers(row.correct_answers);
      
      // Count number of blanks
      const blankCount = (convertedText.match(/____(\\d+)____/g) || []).length;
      
      const blanks = [];
      if (blankCount === 1) {
        // Single blank - all answers are for the same blank
        blanks.push({
          index: 1,
          answers: correctAnswers,
          caseSensitive: false,
          isRegex: false,
        });
      } else {
        // Multiple blanks - need to split answers somehow
        // For now, assume answers are evenly distributed or provided for first blank
        blanks.push({
          index: 1,
          answers: correctAnswers,
          caseSensitive: false,
          isRegex: false,
        });
        
        // Add empty blanks for remaining positions
        for (let i = 2; i <= blankCount; i++) {
          blanks.push({
            index: i,
            answers: [],
            caseSensitive: false,
            isRegex: false,
          });
        }
      }

      const question: BaseQuestion = {
        questionType: 'fill_blank',
        questionText: convertedText,
        explanation,
        points,
        orderIndex: index,
        config: {
          blanks,
        },
        media: undefined,
      };
      return question;
    }

    // Check if it's a short answer question
    if (questionType === 'short_answer_question') {
      const correctAnswers = parseCorrectAnswers(row.correct_answers);
      
      const question: BaseQuestion = {
        questionType: 'short_answer',
        questionText,
        explanation,
        points,
        orderIndex: index,
        config: {
          answers: correctAnswers,
          caseSensitive: false,
          isRegex: false,
        },
        media: undefined,
      };
      return question;
    }

    // Default to short_answer for other types (can be extended)
    const correctAnswers = parseCorrectAnswers(row.correct_answers);
    
    const question: BaseQuestion = {
      questionType: 'short_answer',
      questionText,
      explanation,
      points,
      orderIndex: index,
      config: {
        answers: correctAnswers,
        caseSensitive: false,
        isRegex: false,
      },
      media: undefined,
    };
    return question;
  });

  return { questions };
}

// Main function
function main() {
  // Check for Python
  if (!checkPython()) {
    console.error('Error: Python is not installed. Please install Python first.');
    process.exit(1);
  }

  // Check for qti2txt
  if (!checkQti2txt()) {
    console.error('Error: qti2txt package is not installed. Please install it with: pip install qti2txt');
    process.exit(1);
  }

  // Get zip file path from command line arguments
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.error('Error: Please provide a zip file path as an argument.');
    console.error('Usage: bun index.ts <zip_file_path>');
    process.exit(1);
  }

  const zipFilePath = args[0]!;

  // Check if zip file exists
  if (!existsSync(zipFilePath)) {
    console.error(`Error: Zip file not found: ${zipFilePath}`);
    process.exit(1);
  }

  // Create temporary output directory
  const outputDir = path.join(process.cwd(), 'output');
  if (existsSync(outputDir)) {
    rmSync(outputDir, { recursive: true, force: true });
  }
  mkdirSync(outputDir, { recursive: true });

  // Run qti2txt
  console.log('Running qti2txt...');
  try {
    execSync(`qti2txt -f "${zipFilePath}" -o "${outputDir}"`, { stdio: 'inherit' });
  } catch (error) {
    console.error('Error running qti2txt:', error);
    process.exit(1);
  }

  // Read question_details.csv
  const csvPath = path.join(outputDir, 'question_details.csv');
  if (!existsSync(csvPath)) {
    console.error(`Error: question_details.csv not found in ${outputDir}`);
    process.exit(1);
  }

  console.log('Parsing CSV file...');
  const csvContent = readFileSync(csvPath, 'utf-8');

  // Convert to JSON
  console.log('Converting to JSON...');
  const jsonOutput = convertCSVToJSON(csvContent);

  // Get zip file name without path and extension
  const zipFileName = path.basename(zipFilePath, path.extname(zipFilePath));

  // Create json directory if it doesn't exist
  const jsonDir = path.join(process.cwd(), 'json');
  if (!existsSync(jsonDir)) {
    mkdirSync(jsonDir, { recursive: true });
  }

  // Save JSON file
  const jsonPath = path.join(jsonDir, `${zipFileName}.json`);
  writeFileSync(jsonPath, JSON.stringify(jsonOutput, null, 2), 'utf-8');

  console.log(`✓ Successfully converted to JSON: ${jsonPath}`);
  console.log(`✓ Total questions: ${jsonOutput.questions.length}`);

  // Clean up output directory
  rmSync(outputDir, { recursive: true, force: true });
}

main();
