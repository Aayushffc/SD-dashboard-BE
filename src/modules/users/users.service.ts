import { Injectable } from '@nestjs/common';

@Injectable()
export class UsersService {
  findAll() {
    return [
      {
        id: 1,
        name: 'Aayush',
        email: 'aayush@example.com',
      },
      {
        id: 2,
        name: 'John',
        email: 'john@example.com',
      },
    ];
  }
}
