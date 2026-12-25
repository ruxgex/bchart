/**
 * Extensions compiled to ES5 call the constructor of a base class on their own object: `echarts.Axis.call(this, …)`.
 * A class refuses that, so what the public API hands out is this wrapper. It shares prototype and statics with the class.
 */
export function callable<T extends new (...args: any[]) => any>(Class: T): T {
  const Open: any = function (this: any, ...args: any[]) {
    if (new.target) return Reflect.construct(Class, args, new.target === Open ? Class : new.target);
    const Heir: any = function () {};
    Heir.prototype = Object.getPrototypeOf(this);
    const made = Reflect.construct(Class, args, Heir);
    // Some go on with the result (`_super.call(this) || this`), others with their own object.
    Object.defineProperties(this, Object.getOwnPropertyDescriptors(made));
    return made;
  };
  Open.prototype = Class.prototype;
  return Object.setPrototypeOf(Open, Class);
}
