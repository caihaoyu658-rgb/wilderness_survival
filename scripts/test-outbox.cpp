// g++ -std=c++20 -Iserver/src scripts/test-outbox.cpp -o test-outbox
#include "net/outbox.hpp"
#include <cassert>

int main() {
  using net::Delivery;
  net::Outbox q;
  q.begin() += "abc";
  q.begin(Delivery::Siege) += "OLD";
  q.consume(3);
  q.begin(Delivery::Siege) += "123";
  assert(q.pending() == "123");
  q.consume(1);
  q.begin(Delivery::Siege) += "456";
  q.begin(Delivery::Siege) += "789";
  assert(q.pending() == "23789");
  q.begin() += "reward";
  q.begin(Delivery::Lobby) += "A";
  q.begin(Delivery::Siege) += "B";
  assert(q.pending() == "23789rewardAB");
  q.consume(q.pending().size());
  assert(q.empty());
  q.begin() += std::string(90000, 'a');
  q.begin(Delivery::Lobby) += "C";
  q.consume(89999);
  q.begin(Delivery::Lobby) += "D";
  assert(q.pending() == "aD");
  q.consume(2);
  assert(q.empty());
}
