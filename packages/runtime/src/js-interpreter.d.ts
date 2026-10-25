declare module 'js-interpreter' {
  const Interpreter: new (code: string, init?: (interpreter: any, scope: any) => void) => any;
  export default Interpreter;
}
